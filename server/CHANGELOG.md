# Changelog

## [1.12.3](https://github.com/efiten/core-hunter/compare/server-v1.12.2...server-v1.12.3) (2026-12-26)


### Bug Fixes

* **server:** end earlier logins and links with a password reset ([#830](https://github.com/efiten/core-hunter/issues/830)) ([15256d6](https://github.com/efiten/core-hunter/commit/15256d688c2dc376d363f2c1d133618bee116c41))
* **server:** let the config set the MQTT client id ([#827](https://github.com/efiten/core-hunter/issues/827)) ([cf96fc0](https://github.com/efiten/core-hunter/commit/cf96fc0d6a9e1a7d0711ba25f317c153f4c21fda))

## [1.12.2](https://github.com/efiten/core-hunter/compare/server-v1.12.1...server-v1.12.2) (2026-12-24)


### Bug Fixes

* **server:** build with Go 1.26.12 ([#820](https://github.com/efiten/core-hunter/issues/820)) ([0cfd3d2](https://github.com/efiten/core-hunter/commit/0cfd3d25d07f815df33bcca556d3d09cccf90006))

## [1.12.1](https://github.com/efiten/core-hunter/compare/server-v1.12.0...server-v1.12.1) (2026-12-24)


### Bug Fixes

* **server:** bound the audit log and keep failed logins from hiding events ([#792](https://github.com/efiten/core-hunter/issues/792)) ([1653d1e](https://github.com/efiten/core-hunter/commit/1653d1eb71610410c766901970ae3bd374d91987))
* **server:** bound the companions of an account and log only new ones ([#816](https://github.com/efiten/core-hunter/issues/816)) ([a92b9e9](https://github.com/efiten/core-hunter/commit/a92b9e9d9e503f7a51e95025bb83aff18eeb0db7))
* **server:** bound the labels and the frame of a reception ([#808](https://github.com/efiten/core-hunter/issues/808)) ([25099f9](https://github.com/efiten/core-hunter/commit/25099f99e59d7971888033a7d9a4bfd47451695a))
* **server:** change an account and end its sessions in one step ([#812](https://github.com/efiten/core-hunter/issues/812)) ([7b69836](https://github.com/efiten/core-hunter/commit/7b698366844f7f738b140c58886aee16cccc4c5c))
* **server:** end sessions on a password reset, a disable and after 180 days ([#794](https://github.com/efiten/core-hunter/issues/794)) ([43292b5](https://github.com/efiten/core-hunter/commit/43292b525a5a433b4f88c1ad61d71ca74d1e62e0))
* **server:** keep one hunter's heatmap and the hunter list to 24 h for guests ([#798](https://github.com/efiten/core-hunter/issues/798)) ([5f9436f](https://github.com/efiten/core-hunter/commit/5f9436f38a7adf6221f45c8dc90cfb91a4122884))
* **server:** keep signal and position when a site row takes over a copy ([#802](https://github.com/efiten/core-hunter/issues/802)) ([a8df063](https://github.com/efiten/core-hunter/commit/a8df063816b411e22d85f9ce3fca847ffa13e0fb))
* **server:** keep the reset link when the mail may have gone out ([#818](https://github.com/efiten/core-hunter/issues/818)) ([158efbd](https://github.com/efiten/core-hunter/commit/158efbdffbc7ec2fc9c39f78da9956b0fe0364c9))
* **server:** match a guest's bbox on whole snap cells ([#775](https://github.com/efiten/core-hunter/issues/775)) ([49926da](https://github.com/efiten/core-hunter/commit/49926da47b25a4eccf1750a1deac7063acebf89d))
* **server:** promote bootstrapAdmin only while there is no active admin ([#782](https://github.com/efiten/core-hunter/issues/782)) ([f1489d3](https://github.com/efiten/core-hunter/commit/f1489d340e04dbc5853a3106eabeafc3bc71432f))
* **server:** read the sender of a site reception from its frame ([#804](https://github.com/efiten/core-hunter/issues/804)) ([7377bf0](https://github.com/efiten/core-hunter/commit/7377bf05619511b4f3429238f3e9b1599d1e6272))
* **server:** refuse a site reception dated in the future ([#800](https://github.com/efiten/core-hunter/issues/800)) ([be33da4](https://github.com/efiten/core-hunter/commit/be33da48e5ebc0d8e9fb22f94975926c341279df))
* **server:** refuse oversized messages and positions off the globe ([#784](https://github.com/efiten/core-hunter/issues/784)) ([e22779e](https://github.com/efiten/core-hunter/commit/e22779ea76eac04d23e3980e92976eab2e8d7bb3))
* **server:** send at most one reset mail per address per 15 minutes ([#796](https://github.com/efiten/core-hunter/issues/796)) ([709d339](https://github.com/efiten/core-hunter/commit/709d339a3483b9120dcd92ac6efaf996edc306f8))
* **server:** store a site reception only under the pubkey its topic names ([#790](https://github.com/efiten/core-hunter/issues/790)) ([5b25e68](https://github.com/efiten/core-hunter/commit/5b25e685a0e8e6715b22df74d70a2fe8fcf80e97))
* **server:** take the client address from a trusted proxy only ([#788](https://github.com/efiten/core-hunter/issues/788)) ([0a9f701](https://github.com/efiten/core-hunter/commit/0a9f701a7a454bf10aa1cf553993b810f891d129))


### Performance Improvements

* **server:** keep the time window for ?origin=1 with a box ([#806](https://github.com/efiten/core-hunter/issues/806)) ([92b5522](https://github.com/efiten/core-hunter/commit/92b5522c2297b3967aa4c28b42566bacb164d46f))
* **server:** work out the shortest path per message once for ?origin=1 ([#786](https://github.com/efiten/core-hunter/issues/786)) ([52e80f2](https://github.com/efiten/core-hunter/commit/52e80f21b301e99706c4872fa4dce17dc31d5399))


### Tests

* **server:** cover the conditions on a sender the app names ([#810](https://github.com/efiten/core-hunter/issues/810)) ([029894a](https://github.com/efiten/core-hunter/commit/029894a252def8e33bdafd10a58047934760dc1e))

## [1.12.0](https://github.com/efiten/core-hunter/compare/server-v1.11.1...server-v1.12.0) (2026-11-25)


### Features

* **server:** read what others publish to DutchMeshCore's wardrive topics ([#735](https://github.com/efiten/core-hunter/issues/735)) ([#772](https://github.com/efiten/core-hunter/issues/772)) ([2bc7530](https://github.com/efiten/core-hunter/commit/2bc75302a1d1cff25f4f4ecd23ef0de789626e6e))

## [1.11.1](https://github.com/efiten/core-hunter/compare/server-v1.11.0...server-v1.11.1) (2026-10-31)


### Performance Improvements

* **server,web:** one point query per hex refresh for both cell sizes ([#755](https://github.com/efiten/core-hunter/issues/755)) ([78868fc](https://github.com/efiten/core-hunter/commit/78868fc9c2d922f92667b2623e43eb0423ded194))

## [1.11.0](https://github.com/efiten/core-hunter/compare/server-v1.10.1...server-v1.11.0) (2026-10-23)


### Features

* **auth:** prove possession of a companion before linking it ([#752](https://github.com/efiten/core-hunter/issues/752)) ([5d039cd](https://github.com/efiten/core-hunter/commit/5d039cd8e5871c0185651bddf7b6f952e743ee67))


### Bug Fixes

* **server:** never move a linked companion to another account ([#750](https://github.com/efiten/core-hunter/issues/750)) ([a225b96](https://github.com/efiten/core-hunter/commit/a225b961c6acd13bda5b297e0e3e3bb3ab59e19c))


### Documentation

* **server:** say the positions member gate is not a confidentiality boundary ([#749](https://github.com/efiten/core-hunter/issues/749)) ([72c9224](https://github.com/efiten/core-hunter/commit/72c92244f42fd3a6e831428fbbba713424906e70))

## [1.10.1](https://github.com/efiten/core-hunter/compare/server-v1.10.0...server-v1.10.1) (2026-09-30)


### Bug Fixes

* **server:** keep the node registry in memory on a loop of its own ([#736](https://github.com/efiten/core-hunter/issues/736)) ([4f3e988](https://github.com/efiten/core-hunter/commit/4f3e9881a71f9a51a58d33bb7d3b9c10fa674523))
* **server:** read a refused frame again when the message-id decoder changes ([#737](https://github.com/efiten/core-hunter/issues/737)) ([8586c71](https://github.com/efiten/core-hunter/commit/8586c719eedf2c9540c8cf7c26b617df7a5d65c0))

## [1.10.0](https://github.com/efiten/core-hunter/compare/server-v1.9.0...server-v1.10.0) (2026-09-17)


### Features

* **app,web:** a reading layer that points at the node you heard ([#667](https://github.com/efiten/core-hunter/issues/667)) ([23c823d](https://github.com/efiten/core-hunter/commit/23c823d6b50e871c0220419248f24eba38719f1c))

## [1.9.0](https://github.com/efiten/core-hunter/compare/server-v1.8.0...server-v1.9.0) (2026-09-12)


### Features

* **app,web,server:** drop Sender unknown, the Unnamed chip already selects the same receptions ([#582](https://github.com/efiten/core-hunter/issues/582)) ([f297d9c](https://github.com/efiten/core-hunter/commit/f297d9c993fdf3cf273177b86b0662efcf259a2c))

## [1.8.0](https://github.com/efiten/core-hunter/compare/server-v1.7.0...server-v1.8.0) (2026-08-26)


### Features

* **web,server:** ignore a sender from the map ([#500](https://github.com/efiten/core-hunter/issues/500)) ([1b62809](https://github.com/efiten/core-hunter/commit/1b6280983d8de66c79c836fefe1da77122b893c6))

## [1.7.0](https://github.com/efiten/core-hunter/compare/server-v1.6.0...server-v1.7.0) (2026-08-26)


### Features

* **web,server:** tell a hunter when their member verification comes through ([#531](https://github.com/efiten/core-hunter/issues/531)) ([54981ca](https://github.com/efiten/core-hunter/commit/54981ca8c40788c8f63c27324308e93f23bd4a1d))

## [1.6.0](https://github.com/efiten/core-hunter/compare/server-v1.5.1...server-v1.6.0) (2026-08-26)


### Features

* **app,web,server:** filter receptions by sender-id class ([#528](https://github.com/efiten/core-hunter/issues/528)) ([f10b1ac](https://github.com/efiten/core-hunter/commit/f10b1ace28d7dc55cc80dfc051b2ff58e983aca7))

## [1.5.1](https://github.com/efiten/core-hunter/compare/server-v1.5.0...server-v1.5.1) (2026-08-26)


### Bug Fixes

* **web,server:** say how far back the map reaches instead of "capped" ([#488](https://github.com/efiten/core-hunter/issues/488)) ([5a26e51](https://github.com/efiten/core-hunter/commit/5a26e51ce63675c6e9d703223806df6821850dad)), closes [#440](https://github.com/efiten/core-hunter/issues/440)

## [1.5.0](https://github.com/efiten/core-hunter/compare/server-v1.4.0...server-v1.5.0) (2026-08-25)


### Features

* **server,web:** give a flood with no sender something to filter on ([#497](https://github.com/efiten/core-hunter/issues/497)) ([9362217](https://github.com/efiten/core-hunter/commit/93622172c842693b69db7496c082c40b00e0295a))


### Bug Fixes

* **server,app:** stop one reception blocking every reception behind it ([#505](https://github.com/efiten/core-hunter/issues/505)) ([c49b87a](https://github.com/efiten/core-hunter/commit/c49b87accbfd047aaa1affc6dbdbbea0ab3419d2)), closes [#454](https://github.com/efiten/core-hunter/issues/454)

## [1.4.0](https://github.com/efiten/core-hunter/compare/server-v1.3.0...server-v1.4.0) (2026-08-24)


### Features

* **server,web:** show a visitor everything that has been mapped ([#466](https://github.com/efiten/core-hunter/issues/466)) ([4dc885d](https://github.com/efiten/core-hunter/commit/4dc885d178e7e52965b96be5e59b8ca9bd05fb0f))

## [1.3.0](https://github.com/efiten/core-hunter/compare/server-v1.2.0...server-v1.3.0) (2026-08-19)


### Features

* **app,server:** draw SF8 nodes on the position layer too ([#430](https://github.com/efiten/core-hunter/issues/430)) ([863c3ac](https://github.com/efiten/core-hunter/commit/863c3ac7f82a2e0ebe503e8ad9f005b8cdcf7b2e)), closes [#418](https://github.com/efiten/core-hunter/issues/418)

## [1.2.0](https://github.com/efiten/core-hunter/compare/server-v1.1.1...server-v1.2.0) (2026-08-19)


### Features

* **server,web:** draw node positions from the registry, not from what you heard ([#398](https://github.com/efiten/core-hunter/issues/398)) ([a4ac33b](https://github.com/efiten/core-hunter/commit/a4ac33b60e5062ca6697deb1cf514de7db52c923)), closes [#377](https://github.com/efiten/core-hunter/issues/377)

## [1.1.1](https://github.com/efiten/core-hunter/compare/server-v1.1.0...server-v1.1.1) (2026-08-15)


### Bug Fixes

* **server:** store an unknown gps accuracy as NULL and reject a positionless payload ([#349](https://github.com/efiten/core-hunter/issues/349)) ([3232b90](https://github.com/efiten/core-hunter/commit/3232b90725380626b955f49b025f9086dacfde5c))

## [1.1.0](https://github.com/efiten/core-hunter/compare/server-v1.0.1...server-v1.1.0) (2026-07-27)


### Features

* **web,server:** browsable multi-select target-list picker ([#223](https://github.com/efiten/core-hunter/issues/223)) ([#288](https://github.com/efiten/core-hunter/issues/288)) ([184712b](https://github.com/efiten/core-hunter/commit/184712b101aa84a3aaf0b5adb2898c56f1daacef))

## [1.0.1](https://github.com/efiten/core-hunter/compare/server-v1.0.0...server-v1.0.1) (2026-07-04)


### Build System

* **server:** build image with golang:1.26-alpine (go.mod requires go 1.25) ([e3d081b](https://github.com/efiten/core-hunter/commit/e3d081b301802f3f63f215262b2ccfff201569e4))

## [1.0.0](https://github.com/efiten/core-hunter/compare/server-v0.6.0...server-v1.0.0) (2026-07-04)


### Features

* **server:** user management, roles, and guest data degradation (v1.0) ([a3a9c8a](https://github.com/efiten/core-hunter/commit/a3a9c8a05d9f09e99d23655b213dd91f0459670e))

## [0.6.0](https://github.com/efiten/core-hunter/compare/server-v0.5.0...server-v0.6.0) (2026-07-03)


### Features

* web filter parity with the app (packet-type + direct-only via hops) ([#170](https://github.com/efiten/core-hunter/issues/170)) ([3ce0640](https://github.com/efiten/core-hunter/commit/3ce0640def61afe4fb0331c2ab2e5dfb6a3ffaec))

## [0.5.0](https://github.com/efiten/core-hunter/compare/server-v0.4.1...server-v0.5.0) (2026-07-02)


### Features

* lift the 5000-point cap — paged points fetch (map 25k, Locate all) ([#160](https://github.com/efiten/core-hunter/issues/160)) ([0a1413b](https://github.com/efiten/core-hunter/commit/0a1413b5a027de4417ca31a576b0c1e01f3efa7a))

## [0.4.1](https://github.com/efiten/core-hunter/compare/server-v0.4.0...server-v0.4.1) (2026-07-01)


### Documentation

* dedupe release changelogs (drop merge-commit duplicates) ([#70](https://github.com/efiten/core-hunter/issues/70)) ([10d0528](https://github.com/efiten/core-hunter/commit/10d0528017a72cdc4db530dafaf157a37bb7487f))

## [0.4.0](https://github.com/efiten/core-hunter/compare/server-v0.3.0...server-v0.4.0) (2026-07-01)


### Features

* CoreScope mobile-observer points as two optional map layers (adverts/relays) ([aa411fd](https://github.com/efiten/core-hunter/commit/aa411fdab14d4124d2474f93fa59874bc76f7836)), closes [#60](https://github.com/efiten/core-hunter/issues/60)
* identify every zero-hop node (advert + discover) by ID + role, resolve name via API ([3728f26](https://github.com/efiten/core-hunter/commit/3728f262d84fbeab984d130e0979422326532db9)), closes [#41](https://github.com/efiten/core-hunter/issues/41)
* Locate merges CoreScope sightings + focus-mode hides other points ([ad36014](https://github.com/efiten/core-hunter/commit/ad360145d820d6fea0f98c1b53bb18143d871c9e)), closes [#62](https://github.com/efiten/core-hunter/issues/62)

## [0.3.0](https://github.com/efiten/core-hunter/compare/server-v0.2.0...server-v0.3.0) (2026-06-30)


### Features

* **server,web:** expose server version via /api/version and show it on the site ([c4cde9d](https://github.com/efiten/core-hunter/commit/c4cde9d3e55dc9f193eb0c0df62497e5b34b187c))


### Bug Fixes

* **server:** emit hex coverage coordinates in GeoJSON [lon,lat] order ([e55514b](https://github.com/efiten/core-hunter/commit/e55514b29e73178aba57db2a9702a636bfe27125))

## [0.2.0](https://github.com/efiten/core-hunter/compare/server-v0.1.0...server-v0.2.0) (2026-06-30)


### Features

* analysis website — multi-hunter map at map.on8ar.eu ([#19](https://github.com/efiten/core-hunter/issues/19)) ([42465fb](https://github.com/efiten/core-hunter/commit/42465fb4226677439b5a86d420cb990847b6334d))
