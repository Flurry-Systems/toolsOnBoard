# "Open Onboarding" button for an agency's WordPress site

Lets staff who are logged in to the agency's WordPress site (for example
World of Hope's Manager Portal) open the onboarding app **without a second
password**.

How it works: the button goes to a small WordPress address (`/?go=onboarding`).
At the moment of the click, WordPress makes a signed note ("this is manager X")
that expires in 60 seconds and works once, and sends the browser to the
onboarding app, which checks it and signs them in. See
`server/services/wordpressSignIn.js`.

Agencies **without WordPress** don't need any of this: link to the sign-in
address shown in **Agency settings → Your website** from any website.

**Who can use it:** the email in WordPress must match an **active admin,
manager or supervisor** in the onboarding app, at the same agency. Everyone
else lands on the normal sign-in page with a short message.

---

## 1. Turn it on in the onboarding app

Signed in as an admin: **Agency settings → Your website → Turn on**. Keep that
page open: it shows three values **once**: *Sign-in address*, *Agency number*
and *Secret*.

## 2. Put the secret in `wp-config.php`

The secret goes in WordPress's settings file, not the theme, so it never ends
up in theme backups or copies. Use the **WordPress** server's terminal (on
Bitnami the prompt starts with `bitnami@`), not the onboarding server's.

First a backup, and a line to hold the secret:

```bash
sudo cp /opt/bitnami/wordpress/wp-config.php /opt/bitnami/wordpress/wp-config.php.bak-$(date +%F)
sudo sed -i "/That's all, stop editing/i define( 'ONBOARD_SSO_SECRET', '' );" /opt/bitnami/wordpress/wp-config.php
```

Then put the secret in **with a command, not by typing it** (typing it by hand
is how secrets get cut short, and a typo in this file takes the whole website
down). Run `read -rs S`, paste the secret (box **3. Secret**), press Enter.
Nothing shows, on purpose: it isn't shown or kept in the command history.

```bash
read -rs S
sudo sed -i "s/^.*ONBOARD_SSO_SECRET.*$/define( 'ONBOARD_SSO_SECRET', '$S' );/" /opt/bitnami/wordpress/wp-config.php && unset S
```

Check it, and restart PHP so WordPress reads the new value straight away
(PHP keeps a cached copy of the file):

```bash
sudo grep -cE "^define\( 'ONBOARD_SSO_SECRET', '[0-9a-f]{64}' \);$" /opt/bitnami/wordpress/wp-config.php   # must print 1
sudo php -l /opt/bitnami/wordpress/wp-config.php                                                          # "No syntax errors detected"
sudo /opt/bitnami/ctlscript.sh restart php-fpm
```

If `php -l` shows an error, put the backup back at once:
`sudo cp /opt/bitnami/wordpress/wp-config.php.bak-<date> /opt/bitnami/wordpress/wp-config.php`.

## 3. Add the code to the theme's `functions.php`

```bash
cd /opt/bitnami/wordpress/wp-content/themes/YOUR-THEME
sudo cp functions.php functions.php.bak-$(date +%F)
sudo nano functions.php
```

Paste at the end, then fill in the two values from step 1:

```php
// ── Onboarding (Flurry Systems): "Open Onboarding" button ──────────────────
// The secret is in wp-config.php (ONBOARD_SSO_SECRET).
define( 'ONBOARD_SSO_URL', 'PASTE-THE-SIGN-IN-ADDRESS-HERE' ); // ends in /api/auth/sso
define( 'ONBOARD_AGENCY', 0 ); // the agency number, e.g. 1

function flurry_onboard_b64( $data ) {
    return rtrim( strtr( base64_encode( $data ), '+/', '-_' ), '=' );
}

// A signed note that works once, for 60 seconds.
function flurry_onboard_sign_in_url( $email ) {
    $now     = time();
    $header  = flurry_onboard_b64( json_encode( array( 'alg' => 'HS256', 'typ' => 'JWT' ) ) );
    $payload = flurry_onboard_b64( json_encode( array(
        'aud'    => 'toolonboard',
        'agency' => (int) ONBOARD_AGENCY,
        'email'  => strtolower( $email ),
        'jti'    => bin2hex( random_bytes( 16 ) ),
        'iat'    => $now,
        'exp'    => $now + 60,
        'iss'    => wp_parse_url( home_url(), PHP_URL_HOST ),
    ) ) );
    $signature = flurry_onboard_b64( hash_hmac( 'sha256', "$header.$payload", ONBOARD_SSO_SECRET, true ) );
    return ONBOARD_SSO_URL . '?token=' . rawurlencode( "$header.$payload.$signature" );
}

// The button links to /?go=onboarding: the note is made at the moment of the
// click, so a page left open for a while still works.
add_action( 'template_redirect', function () {
    if ( ( $_GET['go'] ?? '' ) !== 'onboarding' ) {
        return;
    }
    if ( ! is_user_logged_in() ) {
        wp_redirect( wp_login_url( home_url( '/?go=onboarding' ) ) );
        exit;
    }
    $user = wp_get_current_user();
    if ( ! array_intersect( array( 'manager', 'administrator' ), (array) $user->roles ) ) {
        wp_die( 'This page is for managers only.', 'Restricted Access', array( 'response' => 403 ) );
    }
    if ( ! defined( 'ONBOARD_SSO_SECRET' ) || ! ONBOARD_AGENCY ) {
        wp_die( 'Onboarding sign-in is not set up yet.', 'Not set up', array( 'response' => 500 ) );
    }
    nocache_headers();
    header( 'Referrer-Policy: no-referrer' );
    wp_redirect( flurry_onboard_sign_in_url( $user->user_email ), 303 );
    exit;
} );
```

**Check for typos before leaving** (a mistake in `functions.php` takes the
whole website down):

```bash
sudo php -l functions.php     # must say "No syntax errors detected"
```

If it shows an error and you can't spot it, put the backup back:
`sudo cp functions.php.bak-<date> functions.php`.

## 4. Add the button

Wherever the button should appear (World of Hope: the *Staff On-Boarding*
card in `page-manager-portal.php`, replacing
`<span class="mp-soon">COMING SOON</span>`):

```php
<a href="<?php echo esc_url( home_url( '/?go=onboarding' ) ); ?>" class="mp-btn" target="_blank" rel="noopener noreferrer">Open Onboarding</a>
```

## 5. Test

1. Logged in to WordPress as a manager whose email is also an active manager
   in the onboarding app: click **Open Onboarding** → the onboarding
   dashboard opens, signed in.
2. In the onboarding app, that person's **History** shows the WordPress
   sign-in.
3. Copy the address the button led to (before it finishes) and open it again:
   it must land on the sign-in page with "We couldn't sign you in from your
   company website". (Used links never work twice.)

## Replacing or turning off

- **Agency settings → Make a new secret:** the old secret stops working at
  once. Put the new one in with the `read -rs S` commands in step 2 (the line
  already exists, so skip the backup/placeholder part) and restart PHP.
- **Agency settings → Turn off:** the button stops working; WordPress itself
  is unaffected.

## If the button lands on "We couldn't sign you in…"

On the **onboarding** server, the log says why (no secrets in it):

```bash
sudo journalctl -u toolonboard --since "10 min ago" --no-pager | grep "WordPress sign-in refused"
```

| Log says | Fix |
|---|---|
| `invalid signature` | the two secrets differ: compare fingerprints (below), then restart PHP or put the secret in again |
| `no account for that email` | add the person in the onboarding app with their WordPress email |
| `user N is onboarding` | move them to Active |
| `user N is employee` | only admins, managers and supervisors can use the button |
| `jwt expired` / `made in the future` | a server clock is wrong: `timedatectl` on both servers |

**Fingerprints** (8 characters that can't be turned back into the secret; if
they match, the secrets match):

```bash
# WordPress server
sudo grep ONBOARD_SSO_SECRET /opt/bitnami/wordpress/wp-config.php | grep -oE "[0-9a-f]{64}" | tr -d '\n' | sha256sum | cut -c1-8

# Onboarding server (agency number at the end)
cd /opt/toolonboard/server && sudo -u toolonboard node --env-file=.env --input-type=module -e "import pool from './db.js'; import { createHash } from 'node:crypto'; const { rows } = await pool.query('SELECT wordpress_secret FROM organizations WHERE id = 1'); console.log(createHash('sha256').update(rows[0].wordpress_secret ?? '').digest('hex').slice(0, 8)); await pool.end();"
```
