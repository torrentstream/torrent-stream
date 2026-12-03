# Torrent Stream

Self-hostable media server and Stremio compatible addon for torrent streaming, with its own media browser and player, selectable in-memory storage or seeding support and automated TLS.

## How to run the app

### One-line installer

On Linux, macOS and Android (in [Termux](https://termux.dev)):

```bash
curl -fsSL https://github.com/torrentstream/torrent-stream/releases/download/latest/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/torrentstream/torrent-stream/releases/download/latest/install.ps1 | iex
```

There are two versions: `latest` is the stable one, built from the `main` branch, and `preview` has the newest changes, built from the `develop` branch. For `preview`, replace `latest` with `preview` in the address. Run the same line again to update; run the other one to switch.

The installer needs no admin rights. It brings its own Node.js (Termux uses its `nodejs` package), and puts everything in a `torrent-stream` folder in your home folder:

| Folder   | What it holds                                          |
| -------- | ------------------------------------------------------ |
| `app`    | The app, replaced by every update                      |
| `config` | Settings, and `.env` with the ports and encryption key |
| `data`   | Downloads, when storage is set to disk                 |
| `logs`   | The log of the background server                       |

The installer adds a `torrent-stream` command:

| Command                         | What it does                                                  |
| ------------------------------- | ------------------------------------------------------------- |
| `torrent-stream`                | Runs the server until Ctrl+C                                  |
| `torrent-stream start` / `stop` | Runs or stops it in the background                            |
| `torrent-stream status`         | Says whether it runs, and the addresses to open               |
| `torrent-stream autostart on`   | Starts it when you log in (when the phone starts, on Android) |
| `torrent-stream logs`           | Follows the background server's log                           |
| `torrent-stream update`         | Installs the newest version of the same channel               |
| `torrent-stream uninstall`      | Removes it, keeping your settings; `--all` removes them too   |

Autostart uses a systemd user service on Linux, a launch agent on macOS, a scheduled task on Windows, and the [Termux:Boot](https://wiki.termux.com/wiki/Termux:Boot) app on Android (install it from the same place as Termux, and open it once).

On Android, the first install takes a few minutes, as parts of the app are compiled on the phone, and battery optimisation for Termux should be turned off, or Android may stop the server in the background.

On Windows, allow Node.js on private networks when the firewall asks, or other devices can't reach the app.

### Using prebuilt Docker image

There are two images: `latest` is the stable one, built from the `main` branch, and `preview` has the newest changes, built from the `develop` branch. For `preview`, replace `latest` with `preview` in the commands below.

1. Pull the image from Docker Hub:
```bash
docker pull torrentstream/torrent-stream:latest
```

2. Start up container:
```bash
docker run -d \
  --name torrent-stream \
  --restart unless-stopped \
  -e DUCKDNS_TOKEN=your_duckdns_token \
  -e DOMAIN_NAME=your-subdomain.duckdns.org \
  -e ENCRYPTION_KEY=your_random_string \
  -e CONFIG_PATH=/config \
  -p 3000:3000 \
  -p 443:443 \
  -p 6881:6881/tcp \
  -p 6881:6881/udp \
  -v torrent_stream_caddy:/caddy \
  -v torrent_stream_config:/config \
  -v torrent_stream_data:/data \
  torrentstream/torrent-stream:latest
```

Torrent Stream has no authentication by design. It is meant to run on a private/home network only: do not expose ports 3000 or 443 to the internet. Anyone who can reach the app can read your tracker credentials and change its settings. If you need remote access, put it behind a VPN or an authenticating reverse proxy.

Port 6881 (TCP and UDP) is different: it is the BitTorrent port that other peers connect to, so forward it on your router to make seeding work well. Use the same number inside and outside the container, because the app announces its own port to trackers.

### Building Docker image from source

1. Clone the repo
```bash
git clone https://github.com/torrentstream/torrent-stream.git
```

2. Edit the `.env` file as you need
3. Start with Docker Compose:
```bash
docker compose up -d
```

## How to install the addon

Stremio requires addons to be served over HTTPS. There are multiple ways to deal with this.

### Let Torrent Stream bypass the check

Using some client side API calls, Torrent Stream can get around Stremio's HTTPS requirement.

1. Run the app
2. Open your browser at http://localhost:3000 or http://192.168.1.10:3000 (replace LAN IP and port number according to your setup, obviously localhost will only work when the addon and Stremio client is running on the same host)
3. Click the Install Stremio Addon button, the app will detect that it is being served over plain HTTP and a dialog will pop up
4. Enter your credentials and press install, the addon will add itself to your Stremio account

### Use Caddy to resolve certificates

Caddy and it's DuckDNS plugin is bundled with the docker container and it can automatically serve the addon over HTTPS.

1. Create a DuckDNS account: https://www.duckdns.org
2. Create a subdomain in the DuckDNS dashboard and point it to your server's lan IP (you'll also need to disable DNS rebinding protection in your router settings if it was enabled)
3. Set these environment variables for the application:

- DUCKDNS_TOKEN: your DuckDNS token
- DOMAIN_NAME: your-subdomain.duckdns.org

4. Run the app, Caddy will request and renew TLS certificates automatically
5. Open your browser at https://your-subdomain.duckdns.org (wait until Caddy resolves the certificate if the page doesn't load at first)
6. Click the Install Stremio Addon button or right click it and copy link, then use the manifest URL to install it into Stremio

### Bring your own domain and/or reverse proxy

If you already have your own domain and a reverse proxy setup, or any other way to provision TLS certificates, you can use it to serve the addon over HTTPS.

1. Run the app
2. Set up your infrastructure so the addon is accessible at an HTTPS address, then open it in your browser.
3. Click the Install Stremio Addon button or right click it and copy link, then use the manifest URL to install it into Stremio

## Configuration

Open `/config` in the web interface to configure storage behavior, limits,
timeouts, search filters, providers, credentials, Torrentio sources, Torznab
feeds, and seeding for private providers. The settings are saved to
`$CONFIG_PATH/config.json` and applied without restarting the application
where possible. Changing storage mode requires confirmation because it
rebuilds the torrent clients and interrupts active playback.

The application itself only reads these environment variables:

| Variable       | Description                                                                          | Default                                      |
| -------------- | ------------------------------------------------------------------------------------ | -------------------------------------------- |
| PORT           | HTTP listen port.                                                                    | `3000`                                       |
| LOG_LEVEL      | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`.                     | `info`                                       |
| TORRENT_PORT   | Port other peers connect to, over TCP and UDP.                                       | `6881` in the Docker image, random otherwise |
| DOMAIN_NAME    | DuckDNS domain used by the bundled Caddy server.                                     | -                                            |
| DUCKDNS_TOKEN  | DuckDNS token used for DNS-01 TLS.                                                   | -                                            |
| ACME_EMAIL     | Email for the certificate accounts; adds ZeroSSL as a fallback to Let's Encrypt.     | -                                            |
| ENCRYPTION_KEY | Long random key used to encrypt stream URLs.                                         | Development fallback                         |
| CONFIG_PATH    | Directory containing `config.json`, resumable torrent records, and torrent metainfo. | `/config`                                    |
| DATA_PATH      | Default torrent storage path, used until another one is saved in the settings.       | `/data`                                      |

Use `/config` and the configured torrent storage path (default `/data`) with
persistent volumes when durable configuration or file storage is desired, and
`/caddy` when using the bundled Caddy server.
Running multiple application instances against the same paths is unsupported.
