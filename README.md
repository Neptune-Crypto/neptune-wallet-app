# Proteus Wallet

[![Latest release](https://img.shields.io/github/v/release/Neptune-Crypto/neptune-wallet-app)](https://github.com/Neptune-Crypto/neptune-wallet-app/releases/latest)
[![CI](https://github.com/Neptune-Crypto/neptune-wallet-app/actions/workflows/main.yml/badge.svg)](https://github.com/Neptune-Crypto/neptune-wallet-app/actions/workflows/main.yml)

A desktop wallet for [Neptune Cash](https://neptune.cash) (NPT) on Windows, macOS and Linux.

- **You hold the keys.** Your seed phrase never leaves your computer.
- **Payments stay private.** Your computer prepares each payment itself and adds a zero-knowledge
  proof. It shows the network that the payment is valid, but not who paid whom, or how much.
- **Nothing to set up.** The wallet reads the blockchain from a Neptune node, a server that keeps
  a copy of it. One is chosen for you, and you can switch to another or to your own.
- **More than sending and receiving.** Use several accounts, save contacts, request payments with a
  QR code or link, and follow addresses you can't spend from.

![The Wallet page of Proteus Wallet, showing the active account's balance and a list of three accounts](docs/wallet-screenshot.png)

## Download

Get the latest version from the [releases page](https://github.com/Neptune-Crypto/neptune-wallet-app/releases/latest).
Download Proteus Wallet only from that page. Fake wallets are a common way to steal coins, so
be careful with download links you find in messages, ads or search results.

Proteus Wallet is the new name of Neptune Wallet. The files below, and the app's entry in your
system's menus, are still called NeptuneWallet.

| System                                        | File to download                         |
| --------------------------------------------- | ---------------------------------------- |
| Windows, 64-bit                               | `NeptuneWallet_<version>_x64-setup.exe`  |
| macOS 10.15 or later, Intel and Apple Silicon | `NeptuneWallet_<version>_universal.dmg`  |
| Linux x86-64: Debian, Ubuntu                  | `NeptuneWallet_<version>_amd64.deb`      |
| Linux x86-64: Fedora, openSUSE                | `NeptuneWallet-<version>-1.x86_64.rpm`   |
| Linux x86-64: other distributions             | `NeptuneWallet_<version>_amd64.AppImage` |

The Linux files need a recent version of your distribution.

The `.msi` is another Windows installer; most people want the `.exe`. You don't need the
`.sig` files, `latest.json` or the `.app.tar.gz`: the app's updater uses them.

### Check your download

The releases page shows a SHA-256 checksum next to each file. Compare it with the checksum of
the file you downloaded (letter case doesn't matter):

- Windows (PowerShell): `Get-FileHash <file>`
- macOS: `shasum -a 256 <file>`
- Linux: `sha256sum <file>`

If they differ, delete the file and download it again from the releases page.

### Updates

When the wallet starts, it checks the project's GitHub releases for a new version and offers to
install it. Updates are signed by the project, and the app won't install one whose signature
doesn't match. If you choose **Later**, you can install the update from **Settings > About**, which
also shows your version.

## Getting started

1. Install the file you downloaded:
   - Windows: run the `setup.exe`.
   - macOS: open the `.dmg` and drag NeptuneWallet into Applications.
   - Linux: make the `.AppImage` executable (`chmod +x`) and run it, or install the `.deb` or
     `.rpm` with your package manager, for example
     `sudo apt install ./NeptuneWallet_<version>_amd64.deb`.
2. Open the app (listed as NeptuneWallet) and choose **Create a new wallet**, or **Restore from a
   seed phrase** if you already have one (see [Back up and restore](#back-up-and-restore)).
3. Choose a password. It unlocks the app on this computer only, and nobody can reset it.
4. For a new wallet, write down the 18 words of your seed phrase, then fill in the five words the
   app asks for. Read [Keep your seed phrase safe](#keep-your-seed-phrase-safe) first.
5. Let the wallet catch up with the blockchain. The sidebar shows its progress, then **Synced**
   when your balance is up to date.
6. To receive NPT, open **Receive** and copy your address from the **Generation** tab, or choose
   **Request** to show its QR code. Send either to whoever is paying you.

## Keep your seed phrase safe

- Each account has its own seed phrase. Write down every one and keep it offline: it is the only
  way to get that account's coins back if your computer is lost or broken, or if you forget your
  password.
- To see a phrase again, switch to its account and open **Settings > Active account > Seed
  phrase**.
- Anyone who has a seed phrase can spend that account's coins. Never share it, and never type it
  into a website, a chat or a form.
- Nobody from the Neptune project will ever ask for your seed phrase. Anyone who does is
  trying to steal from you.

## Good to know

- Only the active account keeps up with the blockchain. The others catch up when you switch to them.
- When you send, keep the app open until it says **Transaction sent**. Building the proof can take
  a minute or two, or longer on a slower computer.
- Payments can't be reversed, so check the address before you send.
- A payment is **Awaiting confirmation** until a block takes it; blocks come about every 10 minutes.
  If one you sent doesn't go through, open it in **History** to send it again.
- For the most privacy, give each payer their own address.
- The app asks for your password before each payment, and locks itself after 15 minutes without use.
  You can change both in **Settings > Security**.
- Closing the window leaves the wallet running in the system tray (the menu bar on macOS). To quit,
  right-click its icon there and choose **Quit**.

## Back up and restore

### Restore from a seed phrase

Each seed phrase restores its account's coins on any computer. In a new installation, choose
**Restore from a seed phrase**. In a wallet you already use, choose **Add account**, then **Import
from a seed phrase**. The other choices can usually stay as they are:

- **Scan method**: **Full** checks every block. **Fast** is quicker, but tells the node more (see
  [Privacy and security](#privacy-and-security)) and misses proof-of-work (guesser) mining rewards.
- **Number of keys**, under **Advanced options**: 25 is enough for most accounts. If you created
  more addresses than that, enter at least that number, or some payments may not show.
- **Created around**, under **Advanced options**: pick a month at or before the account's first
  payment to skip the blocks before it. When unsure, leave it at the start of the chain.

### If you forgot your password

Quit the app and move its data folder (see below) somewhere else. The app then starts like a new
installation, and you can restore each account from its seed phrase. Don't delete the moved folder
until everything is back.

### Back up the rest

The seed phrase doesn't bring back account names, contacts, address labels, watch-only addresses,
settings, or the record of who you paid. To keep those, quit the app and copy its data folder.
**Settings > Advanced > Data folder** opens it:

- Windows: `%APPDATA%\org.neptunefundamentals.wallet`
- macOS: `~/Library/Application Support/org.neptunefundamentals.wallet`
- Linux: `~/.config/org.neptunefundamentals.wallet` (or under `$XDG_CONFIG_HOME` if set)

To use the copy, put it in the same place before you start the app. It holds your seed phrases too,
so keep it private.

## Privacy and security

By default the wallet connects to the node at `https://wallet.neptunefundamentals.org`. You can
switch to another node, such as your own
[neptune-core](https://github.com/Neptune-Crypto/neptune-core) node, in **Settings >
Advanced > Node**. Use an `https://` address for any node that isn't on your own computer or home
network.

### Syncing and sending

- The node never receives your seed phrase or private keys, so it cannot spend your funds,
  whoever runs it. If it can't be reached, the wallet can't sync or send, but your coins are safe
  and you can switch to another node.
- The wallet downloads whole blocks from the node, and all payments that wait for one, and looks
  for yours on your computer. So the node doesn't learn which coins are yours.
- Setting **Scan method** to **Fast** is the exception. You can do that when you import an
  account or rescan: the wallet then asks the node which blocks hold your coins instead of
  checking every block. The node learns which addresses and payments are yours, but not the
  amounts. It can recognise later payments to those addresses even after you go back to
  **Full**, and it can connect you with someone who uses the same node when one of you pays the
  other. None of this matters with a node of your own.
- When you send, the wallet asks the node for data about the coins you are spending and passes
  the payment to the network through it. The node learns only what the published payment would
  reveal, together with your IP address, even if you cancel the payment before it is sent.
- **Import randomness** reveals more: the node learns which coins on the blockchain the imported
  ones are, and can recognise them later when they are spent.
- Some older coins have to be made public before they can be spent; this is a network rule.
  The app asks first (**Reveal and send**). Those coins' amounts and the address that holds them
  become public, and your other coins are not affected.

### Other connections

- When the app starts, it asks GitHub whether there is a new version, so GitHub sees your IP
  address.
- **Settings > Preferences > Fiat values** shows roughly what your NPT is worth, and is off by
  default. While it is on, the wallet asks CoinGecko for the NPT price every 10 minutes. CoinGecko
  sees your IP address, but never your balance, addresses or payments.
- Block explorer links in the app open `neptunefundamentals.org` in your browser, which then
  sees what you looked up.

## Getting help

If a balance or your history looks wrong, first try **Settings > Active account > Rescan the
blockchain**.

Ask questions on [Telegram](https://t.me/neptune_project) or the
[Neptune forum](https://talk.neptune.cash), and report bugs in
[GitHub issues](https://github.com/Neptune-Crypto/neptune-wallet-app/issues). Add the log if you
can: **Copy** in **Settings > Logs** also includes your app version and operating system.

Never post your seed phrase or password, and check logs and screenshots for addresses you would
rather keep private. Ignore anyone who contacts you privately offering help.

## Build from source

### Prerequisites

- Rust, installed with [rustup](https://rustup.rs). You don't need to pick a toolchain:
  `rust-toolchain.toml` makes rustup use a nightly toolchain, which the code needs.
- Node.js 24 (the version CI uses) and Yarn 1 (`npm install -g yarn`).
- The system libraries Tauri needs. For Windows, macOS and other Linux distributions see
  [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian or Ubuntu:

  ```bash
  sudo apt install build-essential file libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev
  ```

### Run in development mode

The dev build uses the same data folder as an installed Proteus Wallet, so it opens your real
accounts. Quit the installed one first, because only one can run at a time.

On Windows, add `-c core.autocrlf=false` to the `git clone` command, or `yarn lint` flags every
file.

```bash
git clone https://github.com/Neptune-Crypto/neptune-wallet-app.git
cd neptune-wallet-app
yarn install
yarn tauri dev
```

The first build compiles Triton VM and the other Rust dependencies from source, so it is much
slower than later builds. The frontend dev server needs port 3001 to be free.

### Build release packages

On Windows, set a larger stack first, as CI does, or Triton VM's build script overflows its
stack:

```powershell
$env:RUSTFLAGS = "-C link-args=/STACK:8388608"
```

Then build:

```bash
yarn tauri build --no-sign
```

`--no-sign` skips signing the update files. Signing needs the project's private key, so only CI
does it, for official releases. The installers end up in a `bundle` folder under
`src-tauri/target/`.

For a universal macOS build, add both targets and pass `--target`:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
yarn tauri build --no-sign --target universal-apple-darwin
```
