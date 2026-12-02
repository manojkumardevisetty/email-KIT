<?php
declare(strict_types=1);
namespace OCA\GhInvite\AppInfo;

use OCA\GhInvite\GuestReplyMiddleware;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

class Application extends App implements IBootstrap {
	public function __construct() { parent::__construct('ghinvite'); }
	public function register(IRegistrationContext $context): void {
		$context->registerMiddleware(GuestReplyMiddleware::class, true);   // global: must see the dav app's controller
	}
	public function boot(IBootContext $context): void {}
}
