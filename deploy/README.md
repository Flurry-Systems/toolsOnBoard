# Running toolOnboard on AWS (EC2 + RDS)

How the live setup fits together:

```
 browser ──HTTPS──▶ Caddy (ports 80/443) ──┬─ web pages: /opt/toolonboard/client/dist
                                           └─ /api/... ──▶ Node server (127.0.0.1:3001, systemd)
                         one EC2 instance                       │
                                                                └─SSL (certificate checked)─▶ RDS PostgreSQL
```

- **Caddy** is the only thing the internet can reach. It gets HTTPS
  certificates by itself, for our app domain and for each agency's own domain
  (`organizations.custom_domain`). See [Caddyfile](Caddyfile).
- **The Node server** listens on this machine only (127.0.0.1) and is kept
  running by systemd. See [toolonboard.service](toolonboard.service).
- **The database** is Amazon RDS for PostgreSQL. The server connects with
  SSL and checks the database's certificate against Amazon's certificate
  bundle, so it can't be tricked into talking to an impostor.

> [!IMPORTANT]
> **Uploads are test data only for now.** Uploaded and signed documents are
> saved on the server's own disk (`/opt/toolonboard/server/uploads`), which has
> no backups and lives on the same machine as the website. **Before any real
> new hire's documents go in, switch `server/services/storage.js` to Amazon S3**
> (private bucket, encrypted, versioned). Until then, use made-up people only.

In the commands below, replace:

| Placeholder | What it is |
|---|---|
| `app.example.com` | our own app domain (where Flurry Systems' app lives) |
| `DB_ENDPOINT` | the database's endpoint, from the RDS console |
| `ELASTIC_IP` | the server's Elastic IP (its fixed public address) |

Do everything in **one AWS region** (top-right of the console), e.g. us-west-2.

---

## Part 1: First-time setup

### 1. Create the server (EC2 console)

1. **EC2 → Launch instance**:
   - **Name:** `toolonboard`
   - **Image:** **Ubuntu Server 24.04 LTS** (64-bit x86 or Arm both work)
   - **Instance type:** at least **1 GB RAM** (`t3.micro`, or `t3.small` for
     more headroom). Building the web pages needs the memory.
   - **Key pair:** create one and keep the `.pem` file safe (it's the only way
     to SSH in).
   - **Network settings → Create security group** allowing only:
     **SSH (22)** from **My IP**, **HTTP (80)** and **HTTPS (443)** from
     anywhere. Do **not** open 3001 or 5432.
   - **Storage:** 20 GB gp3 is plenty.
2. **EC2 → Elastic IPs → Allocate**, then **Associate** it with the instance.
   That's `ELASTIC_IP`. Without it, the public address changes whenever the
   instance stops and starts.
3. At your DNS provider, add an **A record** `app.example.com → ELASTIC_IP`.

### 2. Create the database (RDS console)

1. **RDS → Create database → Standard create**:
   - **Engine:** PostgreSQL (the newest version offered)
   - **Template:** Free tier while testing; Production later
   - **DB instance identifier:** `toolonboard-db`
   - **Master username:** `postgres` (default); choose a strong password
     ("Self managed") and save it in your password manager
   - **Instance class:** `db.t4g.micro` is enough to start
   - **Connectivity → Compute resource: "Connect to an EC2 compute
     resource"** and pick the `toolonboard` instance. AWS then sets up the
     security groups so **only that server** can reach the database.
   - **Public access: No**
   - **Additional configuration → Initial database name: `toolonboard`**
     (if left blank, no database is created and you'll make it by hand in step 6)
   - **Backups:** leave automated backups on (7 days); encryption on (default)
2. Once its status is **Available**, open it and copy the **Endpoint**
   (something like `toolonboard-db.abc123xyz.us-west-2.rds.amazonaws.com`).
   That's `DB_ENDPOINT`.

Newer RDS PostgreSQL versions require SSL by default (`rds.force_ssl = 1`),
which is what we want.

Connect with SSH, then continue:

```bash
chmod 400 your-key.pem
ssh -i your-key.pem ubuntu@ELASTIC_IP
```

(Or use **EC2 → Instance → Connect → EC2 Instance Connect** in the browser.)

### 3. Install the basics, Node 22 LTS and Caddy

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ca-certificates gnupg postgresql-client

# Node.js 22 LTS, from NodeSource (Ubuntu's own Node is too old).
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
sudo bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
node --version            # should say v22.x

# Caddy, from its official package repository.
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
caddy version
```

Turn on automatic security updates (Ubuntu asks a question; answer Yes):

```bash
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure unattended-upgrades
```

### 4. Create the app's own user and get the code

The server runs as a dedicated user, `toolonboard`, who can't log in and has
no admin rights.

```bash
sudo adduser --system --group --home /var/lib/toolonboard toolonboard
sudo mkdir -p /opt/toolonboard && sudo chown toolonboard:toolonboard /opt/toolonboard
sudo -u toolonboard git clone https://github.com/krystleM26/toolsOnBoard.git /opt/toolonboard
```

If the GitHub repository is private, the clone needs a **deploy key** (a
read-only key for this one repository):

```bash
sudo -u toolonboard mkdir -m 700 -p /var/lib/toolonboard/.ssh
sudo -u toolonboard ssh-keygen -t ed25519 -N '' -f /var/lib/toolonboard/.ssh/id_ed25519
sudo cat /var/lib/toolonboard/.ssh/id_ed25519.pub
# GitHub → repository → Settings → Deploy keys → Add (leave "write access" off), then:
sudo -u toolonboard git clone git@github.com:krystleM26/toolsOnBoard.git /opt/toolonboard
```

### 5. Install packages and build the web pages

```bash
cd /opt/toolonboard/server
sudo -u toolonboard npm ci --omit=dev          # server: only what it needs to run

cd /opt/toolonboard/client
sudo -u toolonboard npm ci                     # client: includes the build tools
sudo -u toolonboard npm run build              # makes client/dist

# The uploads folder must exist (the service may only write there).
sudo -u toolonboard mkdir -p /opt/toolonboard/server/uploads
sudo chmod 700 /opt/toolonboard/server/uploads
```

Caddy (user `caddy`) needs to read `client/dist`. The folders are readable by
everyone by default; check with `sudo -u caddy ls /opt/toolonboard/client/dist`.

### 6. The database certificate bundle

Amazon signs its databases' certificates with its own authority. Download its
bundle so the server can check it's talking to the real database:

```bash
sudo mkdir -p /etc/toolonboard
sudo curl -fsSL -o /etc/toolonboard/rds-global-bundle.pem \
  https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
sudo chmod 644 /etc/toolonboard/rds-global-bundle.pem
```

Check that the connection works **and** the certificate checks out
(`verify-full` = encrypted, signed by Amazon, and the name matches):

```bash
psql "host=DB_ENDPOINT port=5432 dbname=toolonboard user=postgres sslmode=verify-full sslrootcert=/etc/toolonboard/rds-global-bundle.pem" -c 'SELECT version();'
```

If the database `toolonboard` doesn't exist yet, connect with
`dbname=postgres` and run `CREATE DATABASE toolonboard;`.

### 7. The settings file (`server/.env`)

```bash
sudo -u toolonboard cp /opt/toolonboard/server/.env.example /opt/toolonboard/server/.env
sudo chmod 600 /opt/toolonboard/server/.env       # only the app can read it
sudo -u toolonboard nano /opt/toolonboard/server/.env
```

Fill in:

```ini
DATABASE_URL=postgres://postgres:PASSWORD@DB_ENDPOINT:5432/toolonboard
DATABASE_SSL_CA=/etc/toolonboard/rds-global-bundle.pem
NODE_ENV=production
PORT=
JWT_SECRET=<a new long random string: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
RESEND_API_KEY=<from resend.com>
FROM_EMAIL=<an address on a domain verified in Resend>
UPLOAD_DIR=
APP_URL=https://app.example.com
FORM_FILES_DIR=
TRUST_PROXY=
```

Notes:

- **Don't add `?sslmode=...`** to `DATABASE_URL`; the server refuses to start
  if you do, because it would override the certificate check.
- If the database password has special characters (`@ : / ? # %`), they must
  be URL-encoded in `DATABASE_URL`, e.g. `@` → `%40`. Get the encoded form with
  `node -e "console.log(encodeURIComponent(process.argv[1]))" 'the-password'`.
- `NODE_ENV=production` here (as well as in the service) means the npm
  commands below use the SSL settings and refuse to load demo data.
- Leave `TRUST_PROXY` blank: Caddy is on the same machine, which is trusted by
  default.
- Use a **new** `JWT_SECRET`, never the one from your laptop.

### 8. Create the tables and the first admin

```bash
cd /opt/toolonboard/server
sudo -u toolonboard npm run db:migrate
sudo -u toolonboard npm run create-admin       # asks for the details; can create the agency
```

Then set the agency's details (find its id first):

```bash
psql "host=DB_ENDPOINT port=5432 dbname=toolonboard user=postgres sslmode=verify-full sslrootcert=/etc/toolonboard/rds-global-bundle.pem"
```

```sql
SELECT id, name, plan, custom_domain FROM organizations;

UPDATE organizations
   SET forms_inbox_email = 'officeteam@worldofhopesls.com',
       plan              = 'bundle',          -- bundle / addon / standalone
       display_name      = 'World of Hope',
       brand_color       = '#0f766e'          -- lowercase #rrggbb
 WHERE id = 1;
```

**Agency files:** the blank application and handbook live in
`server/form-files/org-<id>/` (see `server/form-files/README.md`). The repository
has World of Hope's application under `org-1`. If World of Hope got a
different id on the live database, move the folder to match:

```bash
sudo -u toolonboard mv /opt/toolonboard/server/form-files/org-1 /opt/toolonboard/server/form-files/org-<id>
```

### 9. Start the server

```bash
sudo cp /opt/toolonboard/deploy/toolonboard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now toolonboard        # start now, and on every boot
systemctl status toolonboard                   # should say "active (running)"
curl -s http://127.0.0.1:3001/api/health       # {"status":"ok","database":"connected"}
```

If it isn't running, read why: `sudo journalctl -u toolonboard -n 50`.
Missing settings and certificate problems are explained there in plain words.

### 10. Start Caddy

```bash
sudo cp /opt/toolonboard/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile                 # CHANGE the email on the first lines
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Open **https://app.example.com**. The very first visit takes a few seconds
while Caddy gets the certificate. Sign in with the admin you created.

Check the security guard on internal routes:
`curl -s -o /dev/null -w '%{http_code}\n' https://app.example.com/api/internal/tls-ask?domain=x`
must print `404`.

---

## Part 2: Adding an agency's own domain

For example, World of Hope wants `onboarding.worldofhopesls.com`.

1. **The agency** adds a DNS record at their provider:
   `onboarding.worldofhopesls.com` **CNAME** `app.example.com`
   (or an **A** record to `ELASTIC_IP`).
2. **We** save the domain (lowercase, no `https://`, no slash):
   ```sql
   UPDATE organizations SET custom_domain = 'onboarding.worldofhopesls.com' WHERE id = 1;
   ```
3. Visit `https://onboarding.worldofhopesls.com`. Caddy asks the server
   "is this one ours?" (`/api/internal/tls-ask`), gets a yes, and fetches the
   certificate, all within a few seconds on the first visit.

Domains that aren't saved in `custom_domain` (or aren't our app domain) are
refused: no certificate, no page. That stops strangers from pointing their
domains at us. Check a domain before telling the agency it's ready:

```bash
curl -s -w ' %{http_code}\n' 'http://127.0.0.1:3001/api/internal/tls-ask?domain=onboarding.worldofhopesls.com'
# "ok 200" = approved
```

---

## Part 3: Deploying an update

After the change is committed and pushed to GitHub:

```bash
# 0. If this update has a new file in server/db/migrations/: take a database
#    snapshot first (RDS → Databases → toolonboard-db → Actions → Take snapshot).

cd /opt/toolonboard
sudo -u toolonboard git pull --ff-only

# 1. Packages (fast when nothing changed).
cd /opt/toolonboard/server && sudo -u toolonboard npm ci --omit=dev
cd /opt/toolonboard/client && sudo -u toolonboard npm ci

# 2. Web pages. Visitors may see a blank page for the few seconds this runs.
sudo -u toolonboard npm run build

# 3. Database changes (does nothing if there are none).
cd /opt/toolonboard/server && sudo -u toolonboard npm run db:migrate

# 4. Restart the server with the new code, and check it.
sudo systemctl restart toolonboard
curl -s http://127.0.0.1:3001/api/health
```

If the Caddyfile or the service file changed in the update, install them again
(steps 9 and 10: copy, then `sudo systemctl daemon-reload` for the service,
`sudo systemctl reload caddy` for Caddy).

**If something goes wrong:** go back to the previous version with
`sudo -u toolonboard git log --oneline -5`, then
`sudo -u toolonboard git checkout <previous-commit>` and repeat steps 1, 2 and 4.
Migrations can't be undone by code. If the update changed the database, restore
the snapshot from step 0 (RDS → Snapshots → Restore creates a *new* database;
put its endpoint in `DATABASE_URL`). When fixed, return with `git checkout main`.

---

## Everyday commands

| What | Command |
|---|---|
| Server log (live) | `sudo journalctl -u toolonboard -f` |
| Caddy log (certificates, errors) | `sudo journalctl -u caddy -f` |
| Restart the server | `sudo systemctl restart toolonboard` |
| Is it healthy? | `curl -s http://127.0.0.1:3001/api/health` |
| Server crashed 5× and stopped retrying | fix the cause, then `sudo systemctl reset-failed toolonboard && sudo systemctl start toolonboard` |

## Before real new-hire data goes in

- [ ] **Switch `storage.js` to S3** (see the note at the top). Today, uploads
      are only on this server's disk.
- [ ] In the meantime, back up the server's disk: **EC2 → Lifecycle Manager**
      (or AWS Backup) for daily EBS snapshots of the instance.
- [ ] Database backups: confirm RDS automated backups are on (RDS → your
      database → Maintenance & backups).
- [ ] Use a separate database user for the app instead of `postgres`.
- [ ] For S3, give the instance an **IAM role** with access to just that
      bucket, so no AWS keys need to go in `.env`.
