# Deploying Faultline

Production runs in three places:

| Part | Where | How it gets there |
|---|---|---|
| Web dashboard | Cloudflare Pages (`app.<domain>`) | `deploy.yml` builds `apps/web` and runs `wrangler pages deploy` |
| api, worker, analyzer, redis, prometheus, grafana, cloudflared | one Linux VM | `deploy.yml` pushes images to GHCR, then SSHes in and runs `docker compose pull && up -d` |
| Database | MongoDB Atlas | already set up (Day 0) |

The VM publishes **no ports**. `cloudflared` dials out to Cloudflare and routes only
`api.<domain>` → `api:4000` and `grafana.<domain>` → `grafana:3000`. SSH is the only port you
open, and only for the deploy job.

Every push to `main` runs CI first; if any job fails, nothing is deployed.

---

## 1. Create the VM

Any 64-bit Linux VM with **2 vCPU, 4 GB RAM, 30 GB disk** or more works (Oracle Cloud Always
Free Ampere, a small EC2/Hetzner/DigitalOcean box). The images are built for `linux/amd64`;
on an ARM (Ampere) VM, add `platforms: linux/amd64,linux/arm64` to the `images` job in
`deploy.yml` first.

Firewall / security group: allow inbound **TCP 22 only** (ideally only from GitHub Actions or
your IP). Do not open 80, 443, 3000, 4000, 9090 or 9464.

## 2. Install Docker and create a deploy user

```bash
# Ubuntu / Debian
curl -fsSL https://get.docker.com | sudo sh
sudo adduser --disabled-password --gecos "" faultline
sudo usermod -aG docker faultline
```

Membership of the `docker` group is root-equivalent on that machine; use this user for
Faultline only.

Create an SSH key **only for deploys** (on your laptop, not the VM) and install its public half:

```bash
ssh-keygen -t ed25519 -f faultline_deploy -N "" -C "faultline deploy"
# copy faultline_deploy.pub into /home/faultline/.ssh/authorized_keys on the VM
```

Record the VM's host key so the deploy job can pin it:

```bash
ssh-keyscan -H <vm-ip> > known_hosts_faultline   # check the fingerprint against the VM console
```

## 3. Check out the repository on the VM

The compose file and the Prometheus/Grafana config come from the repo; the deploy job checks
out exactly the commit it deploys.

```bash
sudo -iu faultline
git clone https://github.com/<owner>/<repo>.git ~/faultline
cd ~/faultline
```

For a private repository, use a read-only [deploy key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)
and clone over SSH.

**Pulling images from GHCR.** Packages pushed by Actions are private by default. Either make
the three `faultline-*` packages public (GitHub → your profile → Packages → package settings),
or log the VM in once with a fine-grained or classic token that has only `read:packages`:

```bash
echo <token> | docker login ghcr.io -u <github-user> --password-stdin
```

## 4. Create `.env` on the VM

```bash
cp .env.example .env && chmod 600 .env
```

Fill in at least:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGODB_URI` | Atlas connection string (add the VM's IP to Atlas Network Access) |
| `REDIS_PASSWORD`, `INTERNAL_TOKEN`, `JWT_SECRET`, `TOTP_ENCRYPTION_KEY` | each `openssl rand -hex 32` |
| `WEB_URL` | `https://app.<domain>` |
| `API_URL` | `https://api.<domain>` |
| `COOKIE_DOMAIN` | `.<domain>` (session cookie shared by app. and api.) |
| `GITHUB_*` | from the GitHub App (step 7) |
| `GEMINI_API_KEY` | your Gemini key |
| `SANDBOX_IMAGE` | `node:20-bookworm` |
| `GRAFANA_ADMIN_PASSWORD` | `openssl rand -base64 24` |
| `GRAFANA_URL` | `https://grafana.<domain>` |
| `GHCR_OWNER` | your GitHub user or org, **lowercase** |
| `TUNNEL_TOKEN` | from step 5 |

`.env` never leaves the VM; it is git-ignored and is not used by the deploy job.

## 5. Create the Cloudflare Tunnel and DNS

The domain must be on Cloudflare (free plan is fine).

1. Cloudflare dashboard → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel** →
   type **Cloudflared** → name it `faultline`.
2. On the install screen, copy the token from the shown command (the long string after
   `--token`) into `TUNNEL_TOKEN` in `.env`. Skip installing cloudflared on the host: it runs
   in compose.
3. **Public hostnames** → add two (these match `infra/cloudflared/config.yml`):

   | Subdomain | Service |
   |---|---|
   | `api.<domain>` | `HTTP` → `api:4000` |
   | `grafana.<domain>` | `HTTP` → `grafana:3000` |

   Cloudflare creates the proxied CNAME records for both automatically.
4. Recommended: **Access** → **Applications** → add a self-hosted app for `grafana.<domain>`
   with a policy that allows only your email, so Grafana's login page is not public.

Never add a hostname for `analyzer`, `redis`, `prometheus` or port `9464`.

## 6. First start

```bash
cd ~/faultline
echo "IMAGE_TAG=latest" > .deploy.env
docker compose -f docker-compose.prod.yml --env-file .env --env-file .deploy.env pull
docker compose -f docker-compose.prod.yml --env-file .env --env-file .deploy.env up -d --wait
docker compose -f docker-compose.prod.yml ps
curl -s https://api.<domain>/api/health     # {"status":"ok","db":"connected",...}
```

Images exist only after the first successful run of `deploy.yml` (step 8). Until then, you can
run the workflow by hand with **Actions → Deploy → Run workflow**.

## 7. GitHub App settings for production

GitHub → Settings → Developer settings → GitHub Apps → your app:

| Setting | Production value |
|---|---|
| Homepage URL | `https://app.<domain>` |
| Callback URL (user authorization) | `https://api.<domain>/api/auth/github/callback` |
| Setup URL (post installation) | `https://api.<domain>/api/install/callback`, with **Redirect on update** checked |
| Webhook URL | `https://api.<domain>/api/webhooks/github` |
| Webhook secret | same as `GITHUB_WEBHOOK_SECRET` in `.env` |
| Permissions | Contents: **Read and write**, Pull requests: **Read and write**, Checks: **Read and write**, Metadata: Read |
| Events | Pull request, Installation, Installation repositories |

Keep a separate development app for local work so the production webhook URL never points at
your laptop.

## 8. GitHub repository secrets and variables

Repository → Settings → **Environments** → create `production` (optionally require a reviewer),
then add:

**Secrets**

| Name | Value |
|---|---|
| `VM_HOST` | VM IP or hostname |
| `VM_USER` | `faultline` |
| `VM_SSH_KEY` | contents of `faultline_deploy` (private key) |
| `VM_KNOWN_HOSTS` | contents of `known_hosts_faultline` (without it the job trusts the first key it sees and warns) |
| `CLOUDFLARE_API_TOKEN` | API token with **Cloudflare Pages: Edit** only |
| `CLOUDFLARE_ACCOUNT_ID` | from the Cloudflare dashboard sidebar |

**Variables**

| Name | Value |
|---|---|
| `VITE_API_URL` | `https://api.<domain>` |
| `CLOUDFLARE_PAGES_PROJECT` | Pages project name (default `faultline`) |

Create the Pages project once: Cloudflare → **Workers & Pages** → **Create** → **Pages** →
**Direct upload**, name it `faultline`, then add the custom domain `app.<domain>`.

`GITHUB_TOKEN` (for pushing to GHCR) is provided by Actions; nothing to add.

## 9. What a deploy does

On every push to `main` (`.github/workflows/deploy.yml`):

1. **CI**: JS lint, format check, tests, web build, `npm audit`; Python ruff + pytest; Docker
   builds. Any failure stops here.
2. **Images**: builds and pushes `ghcr.io/<owner>/faultline-{api,worker,analyzer}` tagged with
   the commit sha and `latest`.
3. **VM**: SSH in, `git checkout <sha>`, write `IMAGE_TAG=<sha>` to `.deploy.env`,
   `docker compose pull`, `up -d --wait` (fails the job if a healthcheck does not pass within
   3 min), prune images older than a week.
4. **Web**: builds `apps/web` with `VITE_API_URL` and uploads it to Cloudflare Pages.

**Rollback**: re-run an older successful Deploy run, or on the VM:

```bash
echo "IMAGE_TAG=<older-sha>" > .deploy.env && git checkout <older-sha>
docker compose -f docker-compose.prod.yml --env-file .env --env-file .deploy.env up -d --wait
```

## 10. Monitoring

- Grafana: `https://grafana.<domain>` (user `admin`, `GRAFANA_ADMIN_PASSWORD`). The **Faultline
  overview** dashboard is the home page.
- Prometheus is not exposed. To look at it: `ssh -L 9090:localhost:9090 ...` and run
  `docker compose -f docker-compose.prod.yml exec prometheus wget -qO- localhost:9090/api/v1/alerts`,
  or add a temporary `ports: ['127.0.0.1:9090:9090']`.
- Alerts (`infra/prometheus/alerts.yml`): QueueBacklog, LLMErrorRate, ServiceDown, JobFailures.
  They appear in Prometheus and on the dashboard; no email/Slack channel is set up.

## 11. Checklist: is it live?

- [ ] `https://api.<domain>/api/health` returns `"db":"connected"`
- [ ] `https://app.<domain>` loads and **Continue with GitHub** returns to the dashboard
- [ ] GitHub App → Advanced → Recent deliveries shows `200` for a test PR
- [ ] The test PR gets the Faultline summary comment and the `Faultline Risk` check
- [ ] Grafana shows webhooks/min and job duration for that PR
