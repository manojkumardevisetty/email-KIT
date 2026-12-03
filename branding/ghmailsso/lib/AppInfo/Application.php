<?php
declare(strict_types=1);
namespace OCA\GhMailSso\AppInfo;

use OCA\GhMailSso\ProvisionMiddleware;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

class Application extends App implements IBootstrap {
	public function __construct() { parent::__construct('ghmailsso'); }
	public function register(IRegistrationContext $context): void {
		$context->registerMiddleware(ProvisionMiddleware::class, true);   // global: must see the mail app's controllers
	}
	public function boot(IBootContext $context): void {}
}
