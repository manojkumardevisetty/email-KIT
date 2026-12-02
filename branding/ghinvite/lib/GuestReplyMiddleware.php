<?php
declare(strict_types=1);
namespace OCA\GhInvite;

use OCA\DAV\Controller\InvitationResponseController;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Middleware;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\IDBConnection;
use OCP\IRequest;
use OCP\IUserManager;
use OCP\IUserSession;

/**
 * Guest answers an invitation from the email (not logged in). With shareapi_only_share_with_group_members=yes,
 * dav's Principal::findByUri() returns null when nobody is logged in, so the REPLY can't reach the organizer
 * ("3.7;Could not find principal"). For these requests only, act as the organizer named in the invitation token
 * row, in memory, for this one request. Nothing is written to the session; it is cleared after the controller.
 */
class GuestReplyMiddleware extends Middleware {
	private const METHODS = ['accept', 'decline', 'processMoreOptionsResult'];
	private bool $active = false;

	public function __construct(
		private IRequest $request,
		private IUserSession $userSession,
		private IUserManager $userManager,
		private IDBConnection $db,
		private ITimeFactory $time,
	) {}

	public function beforeController(Controller $controller, string $methodName): void {
		if (!($controller instanceof InvitationResponseController) || !in_array($methodName, self::METHODS, true)) return;
		if ($this->userSession->getUser() !== null || !method_exists($this->userSession, 'setVolatileActiveUser')) return;
		$token = (string)$this->request->getParam('token', '');
		if ($token === '' || strlen($token) > 255) return;
		$q = $this->db->getQueryBuilder();
		$q->select('organizer', 'attendee', 'expiration')->from('calendar_invitations')
			->where($q->expr()->eq('token', $q->createNamedParameter($token)));
		$res = $q->executeQuery(); $row = $res->fetch(); $res->closeCursor();
		if (!$row || (int)$row['expiration'] < $this->time->getTime()) return;
		// Nextcloud sends an outside guest's REPLY to the organizer, a workspace user's REPLY to that user's own
		// calendar first (InvitationResponseController::buildITipResponse). Resolve that same principal.
		$att = strtolower((string)$row['attendee']);
		$who = $this->user($att) ?? $this->user(strtolower((string)$row['organizer']));
		if ($who === null) return;
		$users = [$who];
		$this->userSession->setVolatileActiveUser($users[0]);
		$this->active = true;
	}

	private function user(string $mailto): ?\OCP\IUser {
		if (!str_starts_with($mailto, 'mailto:')) return null;
		$u = $this->userManager->getByEmail(substr($mailto, 7));
		return (count($u) === 1 && $u[0]->isEnabled()) ? $u[0] : null;
	}

	private function reset(): void {
		if ($this->active) { $this->userSession->setVolatileActiveUser(null); $this->active = false; }
	}
	public function afterController(Controller $controller, string $methodName, Response $response): Response { $this->reset(); return $response; }
	public function afterException(Controller $controller, string $methodName, \Exception $exception): Response { $this->reset(); throw $exception; }
}
