<?php
declare(strict_types=1);
// GlobalHostia email layout for every email the workspace sends (meeting invitations, updates, cancellations, reminders,
// file shares, password resets). Same parts and placeholders as \OC\Mail\EMailTemplate (Nextcloud 31), new look:
// soft background, white card, logo bar, clear heading, detail rows, pill buttons, quiet footer.
namespace OCA\GhMail;

class EMailTemplate extends \OC\Mail\EMailTemplate {

	/** detail rows of invitations: own icons, label above value, a "Join meeting" button for online meetings, the event title as a large row */
	public function addBodyListItem(string $text, string $metaInfo = '', string $icon = '', $plainText = '', $plainMetaInfo = '', $plainIndent = 0): void {
		$kind = $icon !== '' && preg_match('~caldav/(\w+)\.png~', $icon, $m) ? $m[1] : '';
		if ($kind === '') {
			parent::addBodyListItem($text, $metaInfo, $icon, $plainText, $plainMetaInfo, $plainIndent);
			return;
		}
		$plainSave = $this->plainBody;
		parent::addBodyListItem($text, $metaInfo, $icon, $plainText, $plainMetaInfo, $plainIndent);   // keeps the plain-text part exactly as upstream
		$htmlBefore = $this->htmlBody;
		$this->htmlBody = substr($this->htmlBody, 0, strrpos($this->htmlBody, '<tr><td style="width:22px'));
		$html = ($plainText === '' || $plainText === true) ? nl2br(htmlspecialchars($text)) : $text;
		$label = ($plainMetaInfo === '' || $plainMetaInfo === true) ? htmlspecialchars(rtrim($metaInfo, ': ')) : rtrim((string)$metaInfo, ': ');
		$img = $this->urlGenerator->getAbsoluteURL($this->urlGenerator->imagePath('ghmail', $kind . '.png'));
		if ($kind === 'title') {
			$this->htmlBody .= '<tr><td colspan="2" style="padding:18px 18px 14px;border-bottom:1px solid #f0eef7;font-family:Inter,-apple-system,\'Segoe UI\',Roboto,Arial,sans-serif;font-size:20px;line-height:1.3;font-weight:800;color:#171a26">' . $html . '</td></tr>';
			return;
		}
		$join = '';
		if (preg_match('~https://meet\.[^\s"<>]+~', strip_tags(html_entity_decode($html)), $u)) {
			$join = '<div style="margin-top:10px"><a href="' . htmlspecialchars($u[0]) . '" style="display:inline-block;padding:9px 16px;border-radius:10px;background:#5b34d0;background-image:linear-gradient(180deg,#7c4dff,#5b34d0);color:#ffffff;font-size:14px;font-weight:700;text-decoration:none">Join meeting</a></div>';
		}
		$this->htmlBody .= '<tr><td style="width:36px;padding:14px 0 14px 18px;vertical-align:top"><img src="' . htmlspecialchars($img) . '" width="32" height="32" alt="" style="display:block;border:0;width:32px;height:32px"></td>'
			. '<td style="padding:13px 18px 13px 12px;vertical-align:top;border-bottom:1px solid #f0eef7;font-family:Inter,-apple-system,\'Segoe UI\',Roboto,Arial,sans-serif">'
			. ($label !== '' ? '<div style="font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#8a8ea0;margin-bottom:3px">' . $label . '</div>' : '')
			. '<div style="font-size:15px;line-height:1.5;color:#171a26">' . $html . '</div>' . $join . '</td></tr>';
		unset($htmlBefore, $plainSave);
	}

	/** links inside text in the brand colour; the invitation "More options" link reads as a clear third choice */
	public function addBodyText(string $text, $plainText = ''): void {
		if ($plainText !== '' && str_contains($text, '<a ')) {
			$text = preg_replace('~<a href="([^"]+)">\s*[^<]*…\s*</a>~u', '<a href="$1" style="color:#5b34d0;font-weight:600;text-decoration:none">Maybe, or reply with a note &rarr;</a>', $text, 1);
			$text = str_replace('<a href=', '<a style="color:#5b34d0;font-weight:600;text-decoration:none" href=', preg_replace('~<a style="[^"]*" href=~', '<a href=', $text));
		}
		parent::addBodyText($text, $plainText);
	}

	/** PNG logo (most mail apps do not show SVG) from this app's img folder */
	public function addHeader(): void {
		if ($this->headerAdded) {
			return;
		}
		$this->headerAdded = true;
		$logo = $this->urlGenerator->getAbsoluteURL($this->urlGenerator->imagePath('ghmail', 'logo.png'));
		$this->htmlBody .= vsprintf($this->header, [$this->themingDefaults->getDefaultColorPrimary(), $logo, htmlspecialchars($this->themingDefaults->getName()), '']);
	}

	protected string $head = <<<'EOF'
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title></title>
<style type="text/css">@media only screen and (max-width:620px){.gh-card{width:100%!important;border-radius:0!important}.gh-pad{padding-left:22px!important;padding-right:22px!important}.gh-btn a{display:block!important}}</style></head>
<body style="margin:0;padding:0;background:#f4f2fa;-webkit-font-smoothing:antialiased;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#171a26">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f2fa;border-collapse:collapse"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" class="gh-card" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:18px;border-collapse:separate;box-shadow:0 12px 40px rgba(40,25,110,.10);overflow:hidden">
EOF;

	protected string $header = <<<'EOF'
<tr><td style="height:5px;background:#5b34d0;background-image:linear-gradient(90deg,#7c4dff,#c5386f);font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td class="gh-pad" style="padding:22px 36px 6px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle"><img src="%2$s" alt="" height="34" style="display:block;height:34px;width:auto;max-width:160px;border:0"></td>
<td style="vertical-align:middle;padding-left:10px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:700;color:#171a26">%3$s</td>
</tr></table></td></tr>
EOF;

	protected string $heading = <<<'EOF'
<tr><td class="gh-pad" style="padding:18px 36px 4px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:22px;line-height:1.3;font-weight:800;color:#171a26;letter-spacing:-.01em">%s</td></tr>
EOF;

	protected string $bodyBegin = <<<'EOF'
<tr><td class="gh-pad" style="padding:8px 36px 8px">
EOF;

	protected string $bodyText = <<<'EOF'
<p style="margin:0 0 14px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#454a5c">%s</p>
EOF;

	protected string $listBegin = <<<'EOF'
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border:1px solid #ece9f6;border-radius:14px;border-collapse:separate;background:#faf9fd">
EOF;

	protected string $listItem = <<<'EOF'
<tr><td style="width:22px;padding:12px 0 12px 16px;vertical-align:top;color:#8a8ea0;font-size:14px;line-height:1.5">%1$s</td>
<td style="padding:12px 16px 12px 10px;vertical-align:top;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:14.5px;line-height:1.5;color:#171a26;border-bottom:1px solid #f0eef7">%2$s</td></tr>
EOF;

	protected string $listEnd = <<<'EOF'
</table>
EOF;

	protected string $buttonGroup = <<<'EOF'
<table role="presentation" class="gh-btn" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr>
<td style="padding:0 8px 8px 0"><a href="%3$s" style="display:inline-block;min-width:120px;text-align:center;padding:13px 26px;border-radius:12px;background:#5b34d0;background-image:linear-gradient(180deg,#7c4dff,#5b34d0);color:#ffffff;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:700;text-decoration:none">%7$s</a></td>
<td style="padding:0 0 8px 0"><a href="%8$s" style="display:inline-block;min-width:120px;text-align:center;padding:12px 24px;border-radius:12px;border:1.5px solid #e2def0;background:#ffffff;color:#171a26;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:600;text-decoration:none">%9$s</a></td>
</tr></table>
EOF;

	protected string $button = <<<'EOF'
<table role="presentation" class="gh-btn" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr>
<td><a href="%3$s" style="display:inline-block;padding:13px 26px;border-radius:12px;background:#5b34d0;background-image:linear-gradient(180deg,#7c4dff,#5b34d0);color:#ffffff;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:700;text-decoration:none">%7$s</a></td>
</tr></table>
EOF;

	protected string $bodyEnd = <<<'EOF'
</td></tr>
EOF;

	protected string $footer = <<<'EOF'
<tr><td class="gh-pad" style="padding:18px 36px 26px;border-top:1px solid #f0eef7;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:12px;line-height:1.6;color:#8a8ea0">%s</td></tr>
EOF;

	protected string $tail = <<<'EOF'
</table>
<p style="margin:16px 0 0;font-family:Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:11.5px;color:#a3a6b5">Mail, meetings, calendar and files for your business · Hosted in the UAE</p>
</td></tr></table></body></html>
EOF;
}
