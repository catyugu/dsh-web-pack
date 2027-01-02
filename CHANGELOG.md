# Changelog

## 1.0.1

### Fixed

- `dsh-remote-web` admits its own anonymous pairing, landing and `/remote`
  routes through a prepended `webserver/authorize` listener. The public tunnel
  host and the LAN bind host are trusted automatically; no profile `connection`
  row edit is required on 0.4.
- The LAN-bind toggle binds the machine's concrete LAN address instead of
  `0.0.0.0`, which 0.4's web server rejects. The settings card, status text and
  firewall alignment use the concrete address.
- The paired remote app loads its client plugins and app bundles through the
  gated `/remote` channel: 0.4's relative `plugins/??…` and `./assets/…` URLs
  are rewritten in the paired shell, and the channel preserves the `/plugins/`
  trailing slash the loader uses. The public and LAN pages now boot instead of
  showing a blank body.
- A LAN-bound server keeps its desktop control endpoints reachable from the
  machine's own LAN address, and its inner auth/proxy and tunnel targets follow
  the bound address, so the paired page and a tunnel work without a loopback
  listener.

## 1.0.0

The pack targets DeepSeek Harness 0.4. The 0.2 line is no longer supported.

### Changed

- `engines.dsh` is `>=0.4.0-rc.2 <0.5.0-0` on the pack and all three rows.
- `dsh-session-cleanup` reads each workspace's directory from its environment
  (`defaultEnvironmentId`) instead of the removed `Workspace.path`.
- `dsh-better-session`'s compaction panel selects the 0.4 retained-tail form
  (`retainTail: true`) and follows the 0.4 defaults.
- `dsh-remote-web` obtains the inner loopback login URL from the
  `webserver/entry-url` event and declares React 19 peers.
- `dsh-remote-web`'s routes declare anonymous transport admission and perform
  their own pairing/cookie checks, matching the 0.4 Web server's
  default-required route authentication.

### Removed

- The `compactionRetries` control, which the 0.4 compaction engine no longer
  accepts.
- The `api/gate` pairing listener, which the 0.4 connection plugin no longer
  emits.
- The `./invariant` companion, whose runtime registry the Harness no longer
  publishes.

## 0.6.0

Public access gained a second backend: Tailscale Funnel. Every backend now
sits behind one provider contract, so adding another no longer touches the
tunnel manager, the runtime, the pairing gate or the public-base keeper.

### Added

- `tunnel: tailscale` enables Tailscale Funnel on the local port and publishes
  the GUI at the node's fixed `https://<machine>.<tailnet>.ts.net` address:
  no domain, token or download involved. The settings card offers it as a
  fourth public-access option, and a refused Funnel (tailnet not opted in,
  node not logged in, daemon not running) is reported as one readable line.
- `DSH_REMOTE_TAILSCALE_BIN` points the provider at a non-default
  `tailscale` binary. Stopping the row removes the HTTPS:443 mapping it
  created.

### Changed

- `src/ingress/providers/` owns each backend behind `IngressProvider`
  (settings fields, planning, readiness, launch, optional relay capability);
  `providers/index.ts` is the only registry. `tunnel-plan.ts` is gone and
  the runtime no longer branches on a mode name.
- `src/ingress-catalog.ts` is the single table of public-access options and
  their fields, read by both the settings form and the provider registry.

## 0.5.5

Re-sending a question keeps the images and files it carried.

### Fixed

- "重新生成" and "编辑并重发" work on a message with attachments. The replay
  copies the question's own content blocks and replaces only the text, so an
  image or a file is sent again from its durable reference. The operations used
  to refuse such a question as "not plain text", and their replay was text-only
  even when the question carried more.
- A message that is only an image or a file can be regenerated without text.
  Editing it adds the new text first and keeps the attachment.
- The edit dialog names the attachments the replay keeps, so an edit is not a
  surprise removal.

## 0.5.4

Turning remote access off pauses it instead of unpairing every device.

### Changed

- The master switch drops the QR token, closes open streams and stops the
  tunnel, but keeps the paired devices. The `/remote` channel refuses while the
  switch is off, so keeping them is not access, and turning it back on needs no
  new scan. The explicit "停止" action stays destructive: it pauses and forgets
  every device.
- The on/off policy lives only with the routes that already receive `enabled`.
  The pairing service holds no on/off state any more; it just drops the token
  and the connections when the row is switched off.

## 0.5.3

The remote-access settings surface is back: 0.5.2's client threw on every mount.

### Fixed

- The settings model hands `useSyncExternalStore` the same snapshot object
  until something changes. It used to build a fresh object per call, which React
  reads as an endless change: the slot entry aborted with "Maximum update depth
  exceeded" and the sidebar's remote-access surface never rendered.
- The card's hooks are declared before its loading return, so the namespace
  arriving no longer changes the hook count mid-mount.

## 0.5.2

The pack is rebuilt from the inside: same three rows, same install, smaller
artifacts and one settings model per row.

### Changed

- `dsh-remote-web`'s settings surface is one dedicated model plus one form. The
  seven editable fields keep their behavior — staged drafts, invalid input
  blocking the save, one atomic write, inherited values reset by link, a
  save pressed mid-flight running once the first settles — with roughly half
  the code.
- The Host half is split by responsibility: the plugin surface mounts a
  runtime that owns the pairing service, the ingress, the route table and the
  presence sweep. The `/api/pair` family, the phone landing pages and the
  origin fence now live in modules of their own.
- The npm tarball carries runtime files only: 123 files / 447 kB before,
  41 files / 223 kB now. The release check imports every Host entry point from
  the packed tarball instead of counting files.
- The portrait stylesheet is a CSS asset rather than a JS array; the injected
  rules are unchanged.
- The tunnel binary, tunnel settings and pairing semantics are untouched.

### Fixed

- The posture probe counted an unreachable `/api` as an open fence, so a
  stopped port could paint a CRITICAL exposure line in the log. An unreachable
  probe now counts as closed, matching the timeout path.
- A manual Release run compares the version against the tag it was given
  instead of the branch it was started from.
- Staged publishing is the fallback only for an authentication refusal; any
  other publish failure is reported as itself.
- CSS module class names hash the repository-relative stylesheet path, so two
  machines building the same source produce the same client bundle.

### Removed

- The zod schemas on the pair payloads: the routes narrow the four tiny shapes
  directly, which also drops zod from the 1.2 MB Host bundle.
- The `scripts/sync-shared.mjs` markers and the shared-card machinery the rows
  never had: every module is maintained here, in the package that ships it.

## 0.4.3

The card's subtitle stops promising a device limit the row no longer has.

### Changed

- The settings section inside the pairing popup is titled "远程连接设置" /
  "Remote connection settings", starts collapsed, and carries no icon, so it
  reads as one more block of the popup rather than a second surface. Its
  subtitle names what it actually governs: pairing, the public tunnel and LAN
  access.

### Removed

- The paired-device cap. Pairing no longer evicts the oldest device when a new
  one is admitted; sessions end by idle expiry or explicit revocation.
- The stable-hostname relay switch. The relay is what makes a quick tunnel's
  address survive a restart, so it is no longer something a user has to find
  and turn on.

## 0.4.2

The row's settings are one collapsible section, titled for what it configures,
and the two knobs nobody needs are gone.

### Changed

- The settings section inside the pairing popup is titled "远程连接设置" /
  "Remote connection settings" and starts collapsed. It carries no icon, so the
  section reads as one more block of the popup rather than a second surface.

### Removed

- The paired-device cap. Pairing no longer evicts the oldest device when a new
  one is admitted; sessions end by idle expiry or explicit revocation.
- The stable-hostname relay switch. The relay is what makes a quick tunnel's
  address survive a restart, so it is no longer something a user has to find
  and turn on.

## 0.4.1

The pack takes over the remote-access row the upstream author retired — as this
repository's own source tree, with its own tunnel binary.

### Added

- `dsh-remote-web`: scan-to-pair remote access for the Web GUI — QR pairing,
  the gated `/remote` channel, the device roster, the LAN bind toggle, and the
  optional Cloudflare tunnel with its stable-origin relay. It continues
  `@linxin666/dsh-remote-web-ui@0.4.6` (the last release that still serves the
  browser surface) under this repository's own package id.
- Every setting the row has is edited in the pairing popup, in the same sheet a
  user opens to pair a device. No settings card is contributed to the plugin
  manager any more.
- The row installs and owns `cloudflared`: a pinned release is downloaded into
  `$DSH_HOME/dsh-web-pack/remote-web/bin/` and validated by running
  `--version`. `DSH_REMOTE_CLOUDFLARED_BIN` points it at an existing binary.

### Changed

- Row state lives under `$DSH_HOME/dsh-web-pack/remote-web/`
  (`devices.json`, `registry/<profile>.json`). Moving a host off the upstream
  package is an operational step: move the two upstream files there before the
  new row starts.
- The row mounts as `web-pack-remote-web` from this pack's patch.
- Sources are built from `src` by `scripts/build-remote-web.mjs` (esbuild plus a
  CSS-modules loader); the prebuilt upstream bundle is no longer vendored.
- The row's Host half is bundled self-contained (schemastery, yaml and zod
  inlined, no package imports). A row inside the pack's tarball has no
  resolvable `node_modules` of its own, and pnpm does not install the nested
  `file:` dependencies of a tarball dependency, so a row that imported a package
  failed to mount on a clean install.

### Fixed

- The pairing service other plugins read through `ctx.get('remoteWebUiPairing')`
  is registered with `ctx.provide` instead of a cordis `Service` subclass, which
  removes the last runtime import the hosted row could not resolve.

### Removed

- The `cloudflared` npm dependency and the anonymous install heartbeat.

## 0.3.5

The compaction panel tunes the policy the engine actually reads, and the pack
states the Harness it runs on.

### Added

- Both rows declare `engines.dsh` (`>=0.2.1-rc.4 <0.3.0-0`). The Harness checks
  that range before mounting a profile bundle, so a release it does not target
  is refused instead of loading a row against APIs it does not have.

### Changed

- `dsh-better-session` 0.3.5: the panel edits the retained context as a share
  of the message budget or as a token count, chosen with a unit switch, and
  edits the compaction headroom beside the pressure threshold, the summary cap,
  and the retry counts. Saving keeps the engine fields the panel does not own.
- "Reset" shows the configuration of the engine the session actually steps
  with, which belongs to its agent preset rather than to the profile-level
  service, and a configuration the engine refuses is reported instead of
  silently dropped.
- The summary cap falls back to the engine's 65536 rather than 8192.
- `dsh.client.external` no longer lists `react`, `react-dom` and the
  primitives: they are platform-baseline modules the shell seeds.
- `dsh-session-cleanup` 0.3.5: unchanged code, released with the family.

## 0.3.4

The dialog says what it does: it sends the message again, it does not ask the
question again.

### Changed

- `dsh-better-session` 0.3.4: both confirmation dialogs name the message and the
  send. "This removes this message and everything after it, then sends the
  message again." The editor variant says it sends the text below instead, and
  the title, the reading hint and its failure line follow the same wording.
- `dsh-session-cleanup` 0.3.4: unchanged code, released with the family.

## 0.3.3

Re-sending a question removes that question, not the whole turn it lives in.

### Fixed

- `dsh-better-session` 0.3.3: input a user sends while the agent works is
  delivered inside the running turn, so one turn can hold several questions.
  Re-sending one of them removed the turn from its first question on, so the
  questions sent before it and every operation between them left the model
  context and the transcript even though the user never asked for that. The
  removal now starts at the clicked question's own log position: the questions
  before it, and the work they caused, stay.
- The replacement records which question its range starts at, and the page hides
  rows from that question's row instead of hiding every row of the turn. The
  ranges this page remembered before the release still hide their turns: a record
  without a question covers whole turns, and is rewritten with one the next time
  a range is remembered.

### Changed

- Re-sending a question is `POST /api/sessionManage/questions/resend`. The
  `/api/sessionManage/hidden` route, which no caller used and which answered
  every request with an error, is gone.
- `dsh-session-cleanup` 0.3.3: unchanged code, released with the family.

## 0.3.2

Not published: 0.3.3 carries everything this version was staged with.

## 0.3.1

Version only: npm refuses to reuse a version it has already published.

## 0.3.0

One package on npm, and it carries its rows.

### Changed

- `@catyugu/dsh-web-pack` is the only published package. The two rows ship inside
  its tarball as `file:` dependencies under `packages/`: pnpm links them into the
  installed bundle's own `node_modules`, the profile resolves each row through the
  bundle's dependency closure, and the row's own manifest still names its browser
  bundle.
- `dsh plugin add @catyugu/dsh-web-pack --profile web` is the whole install. It
  replaces the three `github:` commands of 0.2.1.
- CI checks that every row is a `file:` dependency, that the tarball carries the
  row's manifest, host entry and browser bundle, and that the patch mounts it.
- The Release workflow stages `@catyugu/dsh-web-pack` on npm for one approval; a
  row package is never published.

## 0.2.1

The compaction panel keeps only its controls.

### Changed

- `dsh-better-session` 0.2.1: the panel no longer explains where its values come
  from. The lines under the scope switch are gone, both the "this session has no
  settings of its own" and the "there is no global default" one, and so is the line
  that announced a reset. The fields show the values in force.
- `dsh-session-cleanup` 0.2.1: unchanged code, released with the family.

## 0.2.0

The compaction settings stopped being one switch over the whole install and became
the session's own, with a global base behind them.

### Changed

- `dsh-better-session` 0.2.0: the panel opens from the composer, next to the
  permission control, and edits either this session's settings or the global base.
  - A session's values live in `better-session.json` inside the session's own
    directory; the global base lives in
    `DSH_HOME/dsh-web-pack/better-session/compaction.json`. A session without
    values of its own inherits the global base, and a subagent inherits its
    parent's values.
  - The values take effect from that session's next turn: the plugin patches the
    engine of the agent that is about to step, and gives the engine back its own
    configuration when the session has no values.
  - The runtime-override switch is gone. Saving is the override, and "Reset"
    fills the form with the engine's own values without committing anything.
  - Fixed: the ratio fields showed `0.800000011920929` instead of `0.8`.
- `dsh-session-cleanup` 0.2.0: unchanged code, released with the family.
- Both compaction routes answer GET and POST only; reset is a form action, not a
  request.

## 0.1.0

The first release of the pack: `dsh-better-session` and `dsh-session-cleanup` as
two packages, each with its own icon and its own switch.

### Added

- `dsh-better-session` 0.1.0: regenerate or edit any question, tune what the
  Harness compacts, and stop the running answer first when asked to.
- `dsh-session-cleanup` 0.1.0: delete one session, clear archived ones, and
  reclaim attachment bytes.
- `cordis.patch.yml` inserts one row per package, so the plugin manager shows both
  sub-components with their own titles, descriptions, and icons.
