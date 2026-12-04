<?php
declare(strict_types=1);
namespace OCA\GhMailSso;

use OCP\AppFramework\Middleware;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IUserSession;
use Psr\Container\ContainerInterface;
use Psr\Log\LoggerInterface;

/**
 * Any request of a signed-in person: set the workspace time zone if they have none.
 * Before any Mail controller runs for a signed-in person: provision their account (one per person, from the
 * domain config made by scripts/mail-sso.sh) and set the master password on it. Mail's own middleware only
 * does the password part when the login password is known, which it never is with OpenID Connect sign-in.
 * Folder list with header X-GH-Folder-Sync: 1 (portal, once an import finishes): re-read the folders from the mail
 * server now. Mail otherwise refreshes the list only every 2 hours and its API has no way to force it.
 */
class ProvisionMiddleware extends Middleware {
	public function __construct(private IUserSession $session, private ContainerInterface $c, private LoggerInterface $log, private IConfig $config, private IRequest $request) {}

	public function beforeController($controller, $methodName) {
		$user = $this->session->getUser();
		if ($user === null) return;
		// every person gets the workspace time zone until they pick their own (calendar emails and reminders use it)
		$tz = $this->config->getSystemValueString('default_timezone', '');
		if ($tz !== '' && $this->config->getUserValue($user->getUID(), 'core', 'timezone', '') === '') {
			$this->config->setUserValue($user->getUID(), 'core', 'timezone', $tz);
		}
		if (!str_starts_with(get_class($controller), 'OCA\\Mail\\') || !class_exists(\OCA\Mail\Service\Provisioning\Manager::class)) return;
		try {
			$m = $this->c->get(\OCA\Mail\Service\Provisioning\Manager::class);
			$configs = $m->getConfigs();
			if ($configs === []) return;
			// first request of a brand-new single sign-on user: the account exists but its email is filled in a moment
			// later; the user id is that email, so use it now (otherwise the first Mail view says "connect your mailbox")
			if (($user->getEMailAddress() ?? '') === '' && filter_var($user->getUID(), FILTER_VALIDATE_EMAIL)) {
				$user->setSystemEMailAddress($user->getUID());
			}
			// provisioning deletes every alias it was not given (they normally come from LDAP); keep the ones the person
			// has (Workspace Mail adds one to send from a shared inbox), or each Mail request removes them again
			$configs = $this->withOwnAliases($configs, $user);
			if ($m->provisionSingleUser($configs, $user)) {
				$m->updatePassword($user, null, $configs);   // master password when the config has one
			}
			if ($methodName === 'index' && $controller instanceof \OCA\Mail\Controller\MailboxesController
				&& $this->request->getHeader('X-GH-Folder-Sync') === '1') {
				$account = $this->c->get(\OCA\Mail\Service\AccountService::class)->find($user->getUID(), (int)$this->request->getParam('accountId'));
				$this->c->get(\OCA\Mail\IMAP\MailboxSync::class)->sync($account, $this->log, true);
			}
		} catch (\Throwable $e) {
			$this->log->warning('ghmailsso: provisioning failed for ' . $user->getUID(), ['exception' => $e]);
		}
	}

	/** The configs with the person's current aliases added (copies; the cached configs stay as they are). */
	private function withOwnAliases(array $configs, $user): array {
		try {
			$account = $this->c->get(\OCA\Mail\Db\MailAccountMapper::class)->findProvisionedAccount($user);
			$own = array_map(fn ($a) => $a->getAlias(), $this->c->get(\OCA\Mail\Db\AliasMapper::class)->findAll($account->getId(), $user->getUID()));
		} catch (\Throwable $e) {
			return $configs;   // no account yet: nothing to keep
		}
		if ($own === []) return $configs;
		return array_map(function ($p) use ($own) {
			$q = clone $p;
			$q->setAliases(array_values(array_unique(array_merge($p->getAliases() ?? [], $own))));
			return $q;
		}, $configs);
	}
}
