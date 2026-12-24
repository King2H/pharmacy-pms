# Power loss: UPS, standby PC and the plug-pull drill

How the pharmacy server survives a power cut, shuts down cleanly when its UPS battery runs low, and is replaced by a
standby PC if it does not come back (#158, revised review CA-21, §9.6 H-01 to H-03).

## What is proven, and where

| What | How | Where |
|---|---|---|
| A power cut during sales loses no sale the counter had confirmed; the stock ledger and the audit chain stay sound | Every container is killed at once while 6 counters sell | CI, on every pull request (`e2e/power-check.sh`) |
| A shutdown by the operating system (what the UPS software triggers) stops PostgreSQL cleanly, and everything comes back by itself | Docker is stopped and started while the counters sell | CI, on every pull request (`e2e/power-check.sh`) |
| PostgreSQL's `fsync`, `synchronous_commit` and `full_page_writes` are on | Read from the running database | CI, on every pull request (`e2e/power-check.sh`) |
| **The server's own disk keeps what it confirmed** | Pulling the plug on the real server | **On site: the drill below. Not done yet.** |
| **The UPS shuts the server down on low battery** | The UPS test below | **On site. Not done yet.** |

A container cannot lose power: the operating system keeps writing what it holds in memory. CI therefore tests the
software, not the hardware. Some consumer SSDs confirm writes they have not yet stored, and lose them in a power
cut. Only the drill on the real server shows whether its disk does. Prefer drives with power-loss protection, or
rely on the UPS shutdown.

## The UPS: shut down cleanly on low battery (once per server)

The UPS needs a USB (or network) connection to the server, so the server knows when the battery runs low. Network
UPS Tools (NUT) watches it and shuts the server down in time.

1. **Connect the UPS's USB cable to the server.** Install NUT and find the UPS:

   ```bash
   sudo apt install nut
   ```

   ```bash
   sudo nut-scanner -U
   ```

2. **Configure NUT for one server watching its own UPS.** In `/etc/nut/nut.conf`:

   ```ini
   MODE=standalone
   ```

   In `/etc/nut/ups.conf`, use the driver that `nut-scanner` printed. It is usually `usbhid-ups`:

   ```ini
   [pharmacy]
       driver = usbhid-ups
       port = auto
       desc = "Pharmacy server UPS"
   ```

   In `/etc/nut/upsd.users`, use a password of your own:

   ```ini
   [upsmon]
       password = choose-a-password
       upsmon primary
   ```

   In `/etc/nut/upsmon.conf`, use the same password. Older NUT versions use `master` in place of `primary`:

   ```ini
   MONITOR pharmacy@localhost 1 upsmon choose-a-password primary
   SHUTDOWNCMD "/sbin/shutdown -h +0"
   ```

   The shutdown command is the operating system's own. It stops Docker, which gives PostgreSQL up to 60 seconds
   to stop cleanly (`stop_grace_period` in `deploy/compose.yml`). Do **not** use `docker compose stop` or `down`
   there: services stopped that way stay stopped when the server starts again.

3. **Start NUT and check that it reads the UPS:**

   ```bash
   sudo systemctl restart nut-server nut-monitor
   ```

   ```bash
   upsc pharmacy@localhost
   ```

   `ups.status: OL` means on line power; `OB` means on battery and `LB` means low battery. NUT shuts the server
   down when the status is `OB LB`. The UPS should give at least 10 minutes on battery, so the counters can finish
   their sales, and keep at least 2 minutes for the shutdown once the battery is low.

4. **Let the server start by itself when the power returns.** In the server's BIOS or UEFI, set *Restore on AC power
   loss* (or *AC recovery*) to *Power On*. Check that Docker starts at boot; it prints `enabled`:

   ```bash
   systemctl is-enabled docker
   ```

   The pharmacy's services then start by themselves, and nobody needs to type anything.

## The standby PC (once, then every month)

A back-office PC prepared to become the server within the hour if the server does not come back.

- **Prepare it once** as in [deployment.md](deployment.md) §1:
  - Ubuntu Server LTS (or Ubuntu Desktop), Docker Engine and Git;
  - the repository checked out at the same version as the server;
  - the images built (`docker compose -f deploy/compose.yml --env-file deploy/.env build`).

  Do not set up a pharmacy on it.
- **Every month**, restore the newest backup onto it, following [restore.md](restore.md) as written. This also
  rehearses the restore on the pharmacy's own hardware. Sign in and look up yesterday's last sale.

  Then delete the copy, **on the standby only**, so no old copy of patient data stays on a PC used for other work:

  ```bash
  docker compose -f deploy/compose.yml --env-file deploy/.env down -v
  ```

  Never run `down -v` on the server.
- **When the server fails:**
  1. Take the server off the network.
  2. Give the standby the server's fixed address.
  3. Restore the newest backup as in [restore.md](restore.md).

  The configuration archive brings back the server's certificate, so the counter PCs connect as before.

| Month | Backup restored | Last sale found | Time taken | By | Signed |
|---|---|---|---|---|---|
| | | | | | |

## The on-site drill: pulling the plug (once on the pilot server, then after a hardware change)

Do it outside opening hours, on the pilot server, with its real disk. Write down every result.

1. **Make a manual backup first**:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env run --rm --no-deps backup run --kind manual
   ```

2. **Sell on two counters at the same time.** Note the receipt number of every sale the counter completed.
3. **Pull the server's own power cable** (not the UPS's), during a sale.
4. **Wait 30 seconds, then reconnect it.** If the server does not start by itself, power it on.
5. **Without typing anything on the server**, wait until the counters can sign in again.
6. **Check that each noted receipt number is in the sales list.** Then run:

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/ledger-check.mjs
   ```

   ```bash
   docker compose -f deploy/compose.yml --env-file deploy/.env exec api node api/dist/audit-verify.mjs
   ```

   Both must pass.
7. **Make one more sale.**
8. **Repeat steps 2 to 7 twice more.**

**Then the UPS test.** Unplug the UPS from the wall while a counter sells, and let it run until the server shuts
down. To test without waiting, `sudo upsmon -c fsd` makes NUT shut the server down now. Then plug the UPS back in.
The server starts again. Check that PostgreSQL stopped cleanly; the log shows `database system is shut down`:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env logs postgres | grep 'shut down'
```

On its next start, it must not show `not properly shut down`.

| Date | Server and disk | Test | Receipts noted | All found | Ledger | Audit | Next sale | By |
|---|---|---|---|---|---|---|---|---|
| | | Plug pull 1 | | | | | | |
| | | Plug pull 2 | | | | | | |
| | | Plug pull 3 | | | | | | |
| | | UPS low battery | n/a | n/a | | | | |

If a noted receipt is missing, stop using that server for the pharmacy. Its disk does not keep what it confirms.
Replace the drive with one that has power-loss protection, and repeat the drill.

Signed (owner): ______________________ Date: ____________
