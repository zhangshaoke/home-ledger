# Docker and NAS

[中文](docker.md)

You need Docker and Docker Compose v2. The image supports x86 (amd64) and ARM (arm64).

## Install

1. Create a new folder on a **local disk** of the NAS, for example `home-ledger`.
2. Put [compose.yaml](https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml) into it.
3. Run this in the folder:

   ```sh
   docker compose up -d --wait
   ```

4. Open `http://address of the NAS:3000` and set a login password at once. Until then, anybody who can open the page can set it.

You can also use the graphical interface of the NAS: create a Compose project, paste the content of `compose.yaml` and start it.

After the start there are two containers: `web` is the page, and `worker` collects mail, updates prices and makes backups. Both must run.

The data is stored in a named volume of Docker, called `FOLDERNAME_data`. **If you start it from a folder with another name, you get a new, empty ledger.** The old data is still in the old volume. `docker compose down` keeps the data, `docker compose down -v` **deletes all data**.

Do not move the data volume to SMB, NFS, WebDAV or a synced drive. The database can be damaged there.

## Settings

It runs without any settings. To change something, create a file `.env` next to `compose.yaml` with one setting per line, and run `docker compose up -d --wait` again.

| Name | Purpose | Default |
|---|---|---|
| `LEDGER_PORT` | The port of the page | `3000` |
| `LEDGER_ORIGIN` | The full address if you use a domain name or HTTPS, see below | empty |
| `LEDGER_SECURE_COOKIE` | Set it to `true` if you use HTTPS | `false` |
| `LEDGER_IMAGE` | The image to use. You can pin a version | `ghcr.io/zhangshaoke/home-ledger:latest` |
| `LEDGER_PETROL_PROVINCE` | The province for petrol prices, takes priority over the choice on the page; `none` reads no prices | empty |
| `LEDGER_PASSWORD_HASH` | The hash of the login password, usually not needed. If it is set, it applies, and the password cannot be changed on the page | empty |
| `DEEPSEEK_API_KEY` | The DeepSeek key. You can also enter it on the page | empty |
| `DEEPSEEK_MODEL`, `DEEPSEEK_CHAT_MODEL` | The models for classification and for 「问账本」 (Ask the ledger) | see `compose.yaml` |
| `LEDGER_IMAP_*`, `LEDGER_SMTP_*` | The mailboxes for collecting and sending, see [Automatic collection](mailbox.en.md) | empty |

`.env` may contain passwords. Run `chmod 600 .env` and do not share it. For all settings, see [.env.example](../.env.example).

## Which address to open

IP addresses, `localhost`, host names without a dot (such as `http://nas:3000`) and `.local` names work directly.

You need to set `LEDGER_ORIGIN` in two cases only: **you use another domain name**, or **you go through a reverse proxy with HTTPS**. Its value is the protocol, name and port in the address bar of the browser, for example `https://ledger.example.com`. If it is not set, the page shows 「这个网址不能打开账本」 (This address cannot open the ledger), or you cannot log in. Once it is set, you can log in and make changes only through this address.

This prevents malicious websites from using your browser to reach the ledger.

## HTTPS

When you open it with `http://`, the password and the content are not encrypted in the network. If you need encryption, put a reverse proxy with HTTPS in front of the ledger. Many NAS devices have one built in. Then write in `.env`:

```text
LEDGER_ORIGIN=https://YOUR-DOMAIN
LEDGER_SECURE_COOKIE=true
```

The proxy must keep `Host`, or forward the requests to an address of the same machine.

## Access from outside

**Do not use port forwarding, and do not put it on the public internet.** You can use a tool like Tailscale to connect your own phone to your home network. The IP address of Tailscale works directly. For its domain name or the HTTPS of Tailscale Serve, set it up as in the section above.

## Backup

The database is backed up automatically every day at 03:00 (Beijing time), and the last 30 days are kept. Old backups are deleted only after the new one was checked. **A backup holds the database only**, without original statements, passwords, authorization code, keys and tokens, see [What is in a backup](backup.en.md).

Make a backup now, then copy all backups into the current folder:

```sh
docker compose exec -T worker ledger-maintenance backup
docker compose cp worker:/data/backups ./ledger-backups
```

Put the copy on another device. It contains all your transactions and is not encrypted.

To save the original statements, passwords and keys as well, copy the whole data folder while the ledger is stopped. Anybody who gets this copy can use the authorization code of your mailbox and your keys, so keep it especially safe:

```sh
docker compose stop
docker compose cp web:/data ./ledger-data
docker compose up -d --wait
```

## Update

```sh
docker compose exec -T worker ledger-maintenance backup
docker compose pull
docker compose stop worker
docker compose up -d --wait
```

`worker` is stopped first, so that the old version does not process data during the upgrade. The first start after an update can take a little longer. Use `docker compose ps` to confirm that both containers are healthy.

To decide yourself when to change the version, write `LEDGER_IMAGE=ghcr.io/zhangshaoke/home-ledger:1.0.0` in `.env`.

A database changed by a new version cannot be used by an old version. To go back to an old version, first restore the backup from before the update, then change back to the old image.

## Restore

```sh
docker compose stop
docker compose run --rm --no-deps --entrypoint ledger-maintenance worker restore /data/backups/FILENAME.db
docker compose up -d --wait
```

`docker compose run --rm --no-deps --entrypoint ls worker /data/backups` lists the existing backups. If the two containers are still running, the restore stops and changes nothing. The backup is checked before the restore, and the previous database is renamed to `ledger.db.replaced-…` and stays in the data volume. The login password does not change.

Restore on a new device: first install and start it once as described above and set a password. Then put the backup in place.

```sh
docker compose cp ./ledger-backups/FILENAME.db worker:/data/backup-to-restore.db
docker compose stop
docker compose run --rm --no-deps --user root --entrypoint chown worker node:node /data/backup-to-restore.db
docker compose run --rm --no-deps --entrypoint ledger-maintenance worker restore /data/backup-to-restore.db
docker compose up -d --wait
```

Then go through [what you must enter again](backup.en.md#after-a-restore-on-another-computer), one by one.

## Forgotten password

The password cannot be recovered, only set again. The data in the ledger is not affected.

```sh
docker compose exec -T web rm /data/secrets/owner-password
docker compose restart web
```

Then open the page at once and set a new password. Until then, anybody who can open the page can set it.

If you use `LEDGER_PASSWORD_HASH`, replace it with the hash of the new password. The commands below do not show the password while you type it (zsh or bash). Write the result into `.env`, then run `docker compose up -d --wait`:

```sh
read -rs ledger_password
printf '%s' "$ledger_password" | docker compose run --rm --no-deps -T --entrypoint node web scripts/password.cjs
unset ledger_password
```

## Build from source

```sh
git clone https://github.com/zhangshaoke/home-ledger.git
cd home-ledger
docker compose -f compose.yaml -f compose.build.yaml up -d --build --wait
```

`compose.yaml` alone downloads the published image. Only together with `compose.build.yaml` is it built from source. Every later `docker compose` command also needs both files.

## If something goes wrong

```sh
docker compose ps
docker compose logs --tail 100 web worker
```

The logs may contain personal information. Read them before you post them in an issue, and replace real content with invented content.
