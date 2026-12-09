# 0028. Security e-mails about sign-ins, with the country from a local GeoIP database

- Status: Accepted
- Date: 2026-12-08

## Context

Every staff sign-in needs a second step (an e-mail code, or an
authenticator app), unless the device is trusted. The code e-mail already
says which browser and IP asked for it, but nothing told the person when:

- a session opened on a device they never used (authenticator users and
  trusted devices get no e-mail at all),
- someone typed their password right and failed the code: the password is
  known to someone else,
- an attack spread over many IPs kept guessing their password: the login
  limit is per IP and e-mail, so it never notices.

We considered answering "wrong e-mail or password" only after the second
step (as some providers do for root accounts). It was turned down: the
second step is an e-mail code for most people, and the code can't be sent
for a wrong password without flooding the real owner's inbox, nor withheld
without leaving them waiting for an e-mail that never comes.

## Decision

Three e-mails, sent by `SecurityAlertService` with `mail.sendLater`. They
are security notices, so they can't be turned off: mails, not notification
templates. Sending one is best effort; a failure is logged and never fails
the sign-in (and gives back the once-a-day slot, so the next one goes).

1. **New sign-in** (`NewSignInNotification`): after `createSession` (not a
   renewal), when the device (browser and system names, no versions:
   "Chrome em Windows") isn't among the ones the account used in the last
   90 days. The account's first sign-in (an invite) sends none. Each
   sign-in is a `sign_ins` row (device, IP, country); session rows can't
   tell this, they go when the session ends. Rows older than 90 days are
   deleted as the user signs in again, so the last one always stays: an
   account back after months isn't taken for a new one. The rows that
   existed before this change don't count, so the first sign-in of each
   account after the deploy sends nothing.
2. **Password guessed** (`PasswordGuessedNotification`): when a wrong code
   locks the second step (5 on one challenge, or the hourly limit of the
   account) opened by the password. A challenge opened by Google
   (`login_challenges.first_factor`) sends none: no password was typed. At
   most one a day.
3. **Many wrong passwords** (`FailedSignInsNotification`): 20 wrong
   passwords on one e-mail in an hour, from any IP. At most one a day, only
   for e-mails with an active account. The account is never locked by it: that
   would let anyone keep a member out.

**"Não foi você?"**: the new-sign-in e-mail links to `/app/secure-account`
with a random token (its SHA-256 in `sign_ins.alert_token_hash`, 7 days).
Opening the link changes nothing (mail scanners open links); the page's
button POSTs `/auth/secure-account`, which ends every session, trusted
device and pending second step of the account, then e-mails a password
reset link. It also stops push to the account's browsers and turns off
the authenticator app, with its recovery codes and any setup left halfway:
the intruder knew the password and could have set up their own app, from
that session or an earlier one on a device the account already knew (which
sent no alert), and it would let them back in and lock the owner out after
the reset. The second step falls back to the e-mail code until the owner
sets the app up again. The reset e-mail goes after the commit; a repeated
click sends it when the first one failed before it went
(`sign_ins.reset_sent_at`). The link works without a session and only protects: a forwarded
one can at most sign the person out. Using it again answers success.

**Country**: the e-mails show the country of the IP ("Brasil"), read from a
local copy of DB-IP's free "IP to Country Lite" database (`.mmdb`, read
with the `maxmind` package), so no IP leaves the server and no lookup costs
anything. The worker's `UpdateGeoIpDatabase` job downloads it on the 3rd of
each month (DB-IP publishes at the start of the month; last month's file
until then) and once at start-up while there is none; `node ace
geoip:update` does it by hand. A download that isn't a valid database never
replaces the file. The API reads the file again when it changes; without
it, the e-mails leave the country out. In Docker the file lives in the
`geoip` volume, shared by the API and the worker. DB-IP's licence (CC BY
4.0) asks for credit where the data shows: the e-mails say "País estimado
pelo IP com dados da DB-IP (db-ip.com)".

The country is shown only. It doesn't decide whether a sign-in is new: the
staff work on 4G, where IPs and even operators change all the time, and a
network rule would send alerts nobody reads.

## Alternatives considered

- **Wrong password reported only after the second step**: see Context.
- **A GeoIP API (ipinfo.io and others)**: no file to keep, but each
  sign-in would send the person's IP to a third party, and a slow or broken
  API would delay or lose the alert.
- **MaxMind GeoLite2**: the same kind of file, but it needs an account and
  a licence key to download.
- **"New" by network (IP /24, operator, country)**: too many false alerts
  on mobile networks.
- **Locking the account after many wrong passwords**: turns the alert into
  a way to keep someone out.

## Consequences

- One more table (`sign_ins`) and a monthly download of about 4 MB.
- The API and the worker must see the same GeoIP file (`GEOIP_DATABASE_PATH`
  or the default `geoip/` folder of the API).
- Tests never download: `GeoIpSource` is swapped, and `.env.test` points at
  a missing file.
