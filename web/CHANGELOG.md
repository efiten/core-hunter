# Changelog

## [1.29.3](https://github.com/efiten/core-hunter/compare/web-v1.29.2...web-v1.29.3) (2026-12-26)


### Bug Fixes

* **web:** load no analytics on the password page ([#832](https://github.com/efiten/core-hunter/issues/832)) ([bcdc08a](https://github.com/efiten/core-hunter/commit/bcdc08a4e4d9bebe3e4db5226683711ce0e74a6e))

## [1.29.2](https://github.com/efiten/core-hunter/compare/web-v1.29.1...web-v1.29.2) (2026-12-24)


### Bug Fixes

* **map:** update MapLibre to 5.24.2 ([#825](https://github.com/efiten/core-hunter/issues/825)) ([f484167](https://github.com/efiten/core-hunter/commit/f484167b4c9cea6ca56f822ac8d3a7aa88971f04))

## [1.29.1](https://github.com/efiten/core-hunter/compare/web-v1.29.0...web-v1.29.1) (2026-12-24)


### Bug Fixes

* **server:** change an account and end its sessions in one step ([#812](https://github.com/efiten/core-hunter/issues/812)) ([7b69836](https://github.com/efiten/core-hunter/commit/7b698366844f7f738b140c58886aee16cccc4c5c))
* **server:** end sessions on a password reset, a disable and after 180 days ([#794](https://github.com/efiten/core-hunter/issues/794)) ([43292b5](https://github.com/efiten/core-hunter/commit/43292b525a5a433b4f88c1ad61d71ca74d1e62e0))
* **server:** keep one hunter's heatmap and the hunter list to 24 h for guests ([#798](https://github.com/efiten/core-hunter/issues/798)) ([5f9436f](https://github.com/efiten/core-hunter/commit/5f9436f38a7adf6221f45c8dc90cfb91a4122884))
* **server:** keep the reset link when the mail may have gone out ([#818](https://github.com/efiten/core-hunter/issues/818)) ([158efbd](https://github.com/efiten/core-hunter/commit/158efbdffbc7ec2fc9c39f78da9956b0fe0364c9))
* **server:** send at most one reset mail per address per 15 minutes ([#796](https://github.com/efiten/core-hunter/issues/796)) ([709d339](https://github.com/efiten/core-hunter/commit/709d339a3483b9120dcd92ac6efaf996edc306f8))
* **web:** say what a guest gets for an older range or an empty hunter list ([#814](https://github.com/efiten/core-hunter/issues/814)) ([c025076](https://github.com/efiten/core-hunter/commit/c02507677638d3701b0c61ca25abded20b7bec67))

## [1.29.0](https://github.com/efiten/core-hunter/compare/web-v1.28.1...web-v1.29.0) (2026-11-25)


### Features

* **server:** read what others publish to DutchMeshCore's wardrive topics ([#735](https://github.com/efiten/core-hunter/issues/735)) ([#772](https://github.com/efiten/core-hunter/issues/772)) ([2bc7530](https://github.com/efiten/core-hunter/commit/2bc75302a1d1cff25f4f4ecd23ef0de789626e6e))

## [1.28.1](https://github.com/efiten/core-hunter/compare/web-v1.28.0...web-v1.28.1) (2026-10-31)


### Bug Fixes

* **web:** a callout with its control in the menu sends the tour copy into the panel ([#760](https://github.com/efiten/core-hunter/issues/760)) ([8592da6](https://github.com/efiten/core-hunter/commit/8592da6c4036921084c7a7e0f569ef57b80b41ec))
* **web:** a registry answer from before a role change, or an older failure, no longer moves the attributor ([#769](https://github.com/efiten/core-hunter/issues/769)) ([087377d](https://github.com/efiten/core-hunter/commit/087377d647df9f2bc98916bd79e536123e7140a3))
* **web:** date a registry slice from when it was asked for ([#765](https://github.com/efiten/core-hunter/issues/765)) ([77badec](https://github.com/efiten/core-hunter/commit/77badecf4ceaaec1150a4341b8252ec3e8ccb282))
* **web:** keep the bar's labels on one line at tablet widths ([#759](https://github.com/efiten/core-hunter/issues/759)) ([f27390c](https://github.com/efiten/core-hunter/commit/f27390c9259e1044510190384b25bddeb2d9e4d4))


### Performance Improvements

* **server,web:** one point query per hex refresh for both cell sizes ([#755](https://github.com/efiten/core-hunter/issues/755)) ([78868fc](https://github.com/efiten/core-hunter/commit/78868fc9c2d922f92667b2623e43eb0423ded194))


### Code Refactoring

* **web:** drop the name-redraw hold, MapLibre never closes a popup on redraw ([#770](https://github.com/efiten/core-hunter/issues/770)) ([ba9a9b0](https://github.com/efiten/core-hunter/commit/ba9a9b0f5fe94f1c30a281fd9ac5d627148df4d3))


### Tests

* **web:** release the mocked resolver when the popup is open, not after 600 ms ([#762](https://github.com/efiten/core-hunter/issues/762)) ([2abc959](https://github.com/efiten/core-hunter/commit/2abc959948958306c90aae79f851ee67ed373a40))
* **web:** retry the zoomfade hover until a painted cell answers ([#767](https://github.com/efiten/core-hunter/issues/767)) ([9331dfa](https://github.com/efiten/core-hunter/commit/9331dfa19082df82d826a085bbeb2f8f2cb857e1))

## [1.28.0](https://github.com/efiten/core-hunter/compare/web-v1.27.0...web-v1.28.0) (2026-10-23)


### Features

* **app:** publish the radio settings with every reception ([#745](https://github.com/efiten/core-hunter/issues/745)) ([8683703](https://github.com/efiten/core-hunter/commit/86837039a23d8a42d5766d2d24c223458a75a2ad))
* **auth:** prove possession of a companion before linking it ([#752](https://github.com/efiten/core-hunter/issues/752)) ([5d039cd](https://github.com/efiten/core-hunter/commit/5d039cd8e5871c0185651bddf7b6f952e743ee67))


### Bug Fixes

* **server:** never move a linked companion to another account ([#750](https://github.com/efiten/core-hunter/issues/750)) ([a225b96](https://github.com/efiten/core-hunter/commit/a225b961c6acd13bda5b297e0e3e3bb3ab59e19c))

## [1.27.0](https://github.com/efiten/core-hunter/compare/web-v1.26.0...web-v1.27.0) (2026-10-02)


### Features

* **app:** show the measured noise floor in the cells and the HUD ([#711](https://github.com/efiten/core-hunter/issues/711)) ([d97cec0](https://github.com/efiten/core-hunter/commit/d97cec002447c12891c9e0d3b606079f8239b36b))

## [1.26.0](https://github.com/efiten/core-hunter/compare/web-v1.25.1...web-v1.26.0) (2026-09-30)


### Features

* **app,web:** ease what the map shows by zoom, on one hex system ([#734](https://github.com/efiten/core-hunter/issues/734)) ([4c2a57b](https://github.com/efiten/core-hunter/commit/4c2a57b52d2386bea479adc2f396819980147fee))
* **app,web:** name a relay on the map the way the app does ([#733](https://github.com/efiten/core-hunter/issues/733)) ([a9aa01a](https://github.com/efiten/core-hunter/commit/a9aa01a1cedf47af34f241079172d0aa50539d1b))
* **app:** send one broker to several collectors under one switch ([#722](https://github.com/efiten/core-hunter/issues/722)) ([8c6da30](https://github.com/efiten/core-hunter/commit/8c6da3057800a28e17e7263354ffa133252c2fbd))
* **web:** export the repeaters heard in view as a 1200×1200 PNG ([#725](https://github.com/efiten/core-hunter/issues/725)) ([d6186bc](https://github.com/efiten/core-hunter/commit/d6186bcea71a0d291b332d9dda4ee0e3c6b77417))


### Bug Fixes

* **app,web:** hang a Discover-heard repeater's star from its own position ([#724](https://github.com/efiten/core-hunter/issues/724)) ([15a6ada](https://github.com/efiten/core-hunter/commit/15a6ada61fe9b7c020783b4a97cfe7db781ea33f))
* **app,web:** put the caret in the target picker's search when it opens ([#721](https://github.com/efiten/core-hunter/issues/721)) ([6bd899c](https://github.com/efiten/core-hunter/commit/6bd899c7515922538720b33707a3283f6324f8da))
* **app:** drop the float window's previous and next buttons ([#717](https://github.com/efiten/core-hunter/issues/717)) ([c957ff3](https://github.com/efiten/core-hunter/commit/c957ff398856d149bc03fc9426d091153d6f2f1a))
* **app:** give the sound the playback buffer instead of the smallest ([#712](https://github.com/efiten/core-hunter/issues/712)) ([dee5484](https://github.com/efiten/core-hunter/commit/dee5484ade64c54f582b6d972c6d2204f6d69afc))
* **app:** hide Chrome's pause on the fullscreen readout ([#715](https://github.com/efiten/core-hunter/issues/715)) ([836d91e](https://github.com/efiten/core-hunter/commit/836d91e010b66111448ac18b1bbf716a064fa05f))
* **app:** keep a space under the HUD on Android ([#710](https://github.com/efiten/core-hunter/issues/710)) ([2754716](https://github.com/efiten/core-hunter/commit/275471684a5d45a9e7316e74abdaab3e78644325))
* **app:** let the fullscreen readout turn with the phone ([#718](https://github.com/efiten/core-hunter/issues/718)) ([fae3749](https://github.com/efiten/core-hunter/commit/fae37493ae5f914262ab0885e20ffd15fd1120ac))
* **app:** put the transmit pop under the receptions it sat over ([#738](https://github.com/efiten/core-hunter/issues/738)) ([2bfc5fa](https://github.com/efiten/core-hunter/commit/2bfc5fa7b975c762674400e15385ddbd1a2cac6e))
* **server:** keep the node registry in memory on a loop of its own ([#736](https://github.com/efiten/core-hunter/issues/736)) ([4f3e988](https://github.com/efiten/core-hunter/commit/4f3e9881a71f9a51a58d33bb7d3b9c10fa674523))
* **web:** keep the map bar on one row between 641 and 767 px ([#732](https://github.com/efiten/core-hunter/issues/732)) ([c44dc1d](https://github.com/efiten/core-hunter/commit/c44dc1d815d59f5bf19435b3d2ed17c8e368ad44))

## [1.25.1](https://github.com/efiten/core-hunter/compare/web-v1.25.0...web-v1.25.1) (2026-09-26)


### Bug Fixes

* **app:** keep the broker presets from config.json for the add form ([#702](https://github.com/efiten/core-hunter/issues/702)) ([5826ef7](https://github.com/efiten/core-hunter/commit/5826ef7b6de91db6d83bf3d6976f72f7789663ff))

## [1.25.0](https://github.com/efiten/core-hunter/compare/web-v1.24.0...web-v1.25.0) (2026-09-26)


### Features

* **app:** ask a selected repeater for its regions, owner and clock ([#695](https://github.com/efiten/core-hunter/issues/695)) ([9c77066](https://github.com/efiten/core-hunter/commit/9c7706691f96bff3ec4a02c576aeaaa52bd86b5b))
* **app:** map the companion's noise floor per cell ([#698](https://github.com/efiten/core-hunter/issues/698)) ([363a0d8](https://github.com/efiten/core-hunter/commit/363a0d88a85a6062cb98ec660be97e2c1d8759ae))
* **app:** publish to several MQTT brokers, with a page to manage them ([#671](https://github.com/efiten/core-hunter/issues/671)) ([27c41df](https://github.com/efiten/core-hunter/commit/27c41dfb5ac0ea850b59aaff58acaf5d41f9c1b8))


### Bug Fixes

* **app,web:** keep node names on the screen and clear of what sits over the map ([#692](https://github.com/efiten/core-hunter/issues/692)) ([35c8963](https://github.com/efiten/core-hunter/commit/35c8963d2c7a33ba919dcd068422dd19f0eabf2f))
* **app:** attach a short id only when its whole chain agrees on the name ([#693](https://github.com/efiten/core-hunter/issues/693)) ([4723ff7](https://github.com/efiten/core-hunter/commit/4723ff7ead78c28d9f06c27b1312f307485baef7))
* **app:** let the menu button's tint mean the attenuator and its dot mean news ([#694](https://github.com/efiten/core-hunter/issues/694)) ([a258012](https://github.com/efiten/core-hunter/commit/a258012ef6261e7c775e985a6ab250576d8aa730))
* **web:** draw the reach through a registry outage, and say for 3 s which side is out ([#691](https://github.com/efiten/core-hunter/issues/691)) ([688827a](https://github.com/efiten/core-hunter/commit/688827add183e76f6442b1aa386eb930492ba984))


### Tests

* **web:** fast-forward the map refresh instead of waiting it out ([#697](https://github.com/efiten/core-hunter/issues/697)) ([94f2d14](https://github.com/efiten/core-hunter/commit/94f2d14e6f1e91c7d1116a1922022e4cfe35271d))
* **web:** tap a glyph only once a click there would reach it ([#690](https://github.com/efiten/core-hunter/issues/690)) ([fa5538c](https://github.com/efiten/core-hunter/commit/fa5538c9fdd16f48e9cfa8e4ea72aab2d26f501b))

## [1.24.0](https://github.com/efiten/core-hunter/compare/web-v1.23.0...web-v1.24.0) (2026-09-24)


### Features

* **app,web:** draw the node layer's glyphs as GL layers, not DOM markers ([#682](https://github.com/efiten/core-hunter/issues/682)) ([3928ebf](https://github.com/efiten/core-hunter/commit/3928ebf461a145964c80ca4d5ab09b7813020d63))
* **app:** read the whole radio from SELF_INFO, and name the self-advert setting for what it is for ([#683](https://github.com/efiten/core-hunter/issues/683)) ([05da05b](https://github.com/efiten/core-hunter/commit/05da05b1e16d7ad1aa9d973c30e76ff43ca62bdf))
* **web:** one control above the hunter list that selects all, or clears the pick ([#678](https://github.com/efiten/core-hunter/issues/678)) ([07d0753](https://github.com/efiten/core-hunter/commit/07d07531fd0b1249f43c599c6f7e2acc65a5634c))


### Bug Fixes

* **app,web:** let the FAB ring count the on states, so off is not a segment ([#677](https://github.com/efiten/core-hunter/issues/677)) ([4a1d3a2](https://github.com/efiten/core-hunter/commit/4a1d3a29aed7c07d8fb362e399b3a6c41610bfee))
* **app,web:** print an unnamed sender's id once in the target list ([#676](https://github.com/efiten/core-hunter/issues/676)) ([3f7d465](https://github.com/efiten/core-hunter/commit/3f7d46525854e63c01b95fc8664bcae4fa530f76))
* **app:** fold a node's prefixes into one row without an advert in the window ([#681](https://github.com/efiten/core-hunter/issues/681)) ([48734ef](https://github.com/efiten/core-hunter/commit/48734ef3a885e1ea059d46f211426d7e3d742fdd))
* **app:** keep the points of earlier rides on the map down to zoom 12 ([#670](https://github.com/efiten/core-hunter/issues/670)) ([789997d](https://github.com/efiten/core-hunter/commit/789997dbd118943e16f6768a8a35996459796978))
* **app:** open the float readout through fullscreen on Android, so capture goes on ([#672](https://github.com/efiten/core-hunter/issues/672)) ([425b889](https://github.com/efiten/core-hunter/commit/425b8898af1e25062ae6d8bb3a1a7a31e990c1f0))
* **app:** ship MapLibre in the build, so the launch needs no other host ([#673](https://github.com/efiten/core-hunter/issues/673)) ([82180cc](https://github.com/efiten/core-hunter/commit/82180ccfe076447e707de122a490c66d53d0848c))
* run the changelog generator's CLI on Windows ([#686](https://github.com/efiten/core-hunter/issues/686)) ([233865d](https://github.com/efiten/core-hunter/commit/233865d0310301b2cd930ff17d52388e375f08cf))
* **web:** give the picker rows their own look back from the bar ([#680](https://github.com/efiten/core-hunter/issues/680)) ([da616ff](https://github.com/efiten/core-hunter/commit/da616ffc087d3508b475835c55221d896f0e8239))
* **web:** make a node's estimate from the whole window, not from the view ([#675](https://github.com/efiten/core-hunter/issues/675)) ([9255d75](https://github.com/efiten/core-hunter/commit/9255d7590c61c603df7aeeddea0021c5553fa845))
* **web:** paint the active stop of the View control, and give the quick ranges their own look ([#674](https://github.com/efiten/core-hunter/issues/674)) ([b9c2eb3](https://github.com/efiten/core-hunter/commit/b9c2eb3ecc6eb1624ab4777d42a6b22495b4c768))

## [1.23.0](https://github.com/efiten/core-hunter/compare/web-v1.22.0...web-v1.23.0) (2026-09-17)


### Features

* **app,web:** a reading layer that points at the node you heard ([#667](https://github.com/efiten/core-hunter/issues/667)) ([23c823d](https://github.com/efiten/core-hunter/commit/23c823d6b50e871c0220419248f24eba38719f1c))
* **app,web:** one control for where nodes are, and a glyph key that lives in the popup ([#653](https://github.com/efiten/core-hunter/issues/653)) ([640d5ae](https://github.com/efiten/core-hunter/commit/640d5aea4bfc1fe2e7a3dffb848786c95232feda))
* **map:** select any repeater's reach, and dim the rest of the map with it ([#656](https://github.com/efiten/core-hunter/issues/656)) ([1142292](https://github.com/efiten/core-hunter/commit/114229213c1f2031ac603e1dc9452f3e74bb7482))
* **web:** one control rail on the map, and the ticker pinned on a phone ([#657](https://github.com/efiten/core-hunter/issues/657)) ([5360f70](https://github.com/efiten/core-hunter/commit/5360f70cd9d568cc2ef63eca10f96690d779b59c))


### Bug Fixes

* **app,web:** make the receptions card and the map agree on what is on show ([#652](https://github.com/efiten/core-hunter/issues/652)) ([c44bcfc](https://github.com/efiten/core-hunter/commit/c44bcfc7b5814c7be444fc11e992aa1716641fb0))
* **app,web:** mount the overlays when the style is ready, not when its tiles are ([#654](https://github.com/efiten/core-hunter/issues/654)) ([4f9fef2](https://github.com/efiten/core-hunter/commit/4f9fef27f8913506fa654732819782c8314679bc))
* **map:** show when a reception arrived and which ride it belongs to ([#655](https://github.com/efiten/core-hunter/issues/655)) ([7d476bd](https://github.com/efiten/core-hunter/commit/7d476bda9e309504cc7329c25c060c2d3553520a))
* **web:** stand the map readout above the attribution, not on it ([#659](https://github.com/efiten/core-hunter/issues/659)) ([8b9d47d](https://github.com/efiten/core-hunter/commit/8b9d47df87de5194cbab64596239bc84e1fd63fb))


### Miscellaneous Chores

* build the release notes from one file per entry ([#642](https://github.com/efiten/core-hunter/issues/642)) ([9c053c0](https://github.com/efiten/core-hunter/commit/9c053c033d5a91a15dc7ed1c5779cc29e292a9b9))

## [1.22.0](https://github.com/efiten/core-hunter/compare/web-v1.21.0...web-v1.22.0) (2026-09-12)


### Features

* **app,web,server:** drop Sender unknown, the Unnamed chip already selects the same receptions ([#582](https://github.com/efiten/core-hunter/issues/582)) ([f297d9c](https://github.com/efiten/core-hunter/commit/f297d9c993fdf3cf273177b86b0662efcf259a2c))
* **app,web:** every repeater's reach at once, in its own hue, as the third stop of Node positions ([#593](https://github.com/efiten/core-hunter/issues/593)) ([e7dded6](https://github.com/efiten/core-hunter/commit/e7dded615150ef87bb7493fd1075e8e1b410fcb7))
* **app,web:** make the two filter panels one panel ([#573](https://github.com/efiten/core-hunter/issues/573)) ([488b4e2](https://github.com/efiten/core-hunter/commit/488b4e2d93d6f99f0affbf41d6183018807f1069))
* **app,web:** show the id beside a resolved name in the receptions ticker ([#584](https://github.com/efiten/core-hunter/issues/584)) ([f397b09](https://github.com/efiten/core-hunter/commit/f397b094ddff4601855dc9697ac172311b7f131d))
* **app:** add Share my node name, off by default, sending a zero-hop advert each cycle a companion is the target ([#577](https://github.com/efiten/core-hunter/issues/577)) ([2acbdad](https://github.com/efiten/core-hunter/commit/2acbdadadca3d158b44c313d09f2701e53dfd37d))
* **app:** ask a selected companion for its telemetry each cycle, zero-hop, and keep what it answers per node ([#578](https://github.com/efiten/core-hunter/issues/578)) ([cfcc130](https://github.com/efiten/core-hunter/commit/cfcc130937dc84b0e654788a948edeaddbea4e4c))
* **app:** draw earlier rides as coverage and outlines, pulse the newest reception, and name the nodes in a hex cell ([#579](https://github.com/efiten/core-hunter/issues/579)) ([e348c4c](https://github.com/efiten/core-hunter/commit/e348c4cd872a9c9ef3a5b5de65af4b008d8fba7c))
* **app:** let the HUD follow the ticker's stand, act on the shown sender, and float it over other apps ([#575](https://github.com/efiten/core-hunter/issues/575)) ([ec9c9ed](https://github.com/efiten/core-hunter/commit/ec9c9ed0b8dc7a9a6cb185d4156a3a72eb440feb))
* **app:** look ahead while the map turns with you, and give the compass button three stops ([#585](https://github.com/efiten/core-hunter/issues/585)) ([a7b0f99](https://github.com/efiten/core-hunter/commit/a7b0f99893dc66e410bbd29a00e2a8f60819afef))
* **app:** make the HUD the ticker's playhead, so a name that resolves later reaches it ([#583](https://github.com/efiten/core-hunter/issues/583)) ([0205138](https://github.com/efiten/core-hunter/commit/020513899c28651c3d3a1bb6bd41487b0a0ccf57))
* **app:** name a short id only when the registries of the SF agree, and mark it as a guess ([#587](https://github.com/efiten/core-hunter/issues/587)) ([1a8798a](https://github.com/efiten/core-hunter/commit/1a8798a7d7c01c582bd30cdee7719a60430e923a))
* **app:** ship terrain on the AWS DEM, raised by the 3D view, with an exaggeration setting ([#586](https://github.com/efiten/core-hunter/issues/586)) ([2aad6e4](https://github.com/efiten/core-hunter/commit/2aad6e47e2963f35e1f21fab37df3ccbd79b6a15))
* **app:** size the receptions card to what it holds, in steps ([#570](https://github.com/efiten/core-hunter/issues/570)) ([2ab97cb](https://github.com/efiten/core-hunter/commit/2ab97cb31f57605f40631a582691daba235c8b02))
* **web:** bring the app's 3D to the map: view button, bars, pillars, buildings, terrain and rotation ([#596](https://github.com/efiten/core-hunter/issues/596)) ([b0f3054](https://github.com/efiten/core-hunter/commit/b0f30542bc43393cb0b463823c6b4dc781a890e7))
* **web:** bring the map's receptions ticker onto the app's card model ([#571](https://github.com/efiten/core-hunter/issues/571)) ([7da4ca9](https://github.com/efiten/core-hunter/commit/7da4ca90057536f8ab6a9cae4531a00384b6f551))
* **web:** make the map's bar one row that names the product, at every width ([#572](https://github.com/efiten/core-hunter/issues/572)) ([efb3eeb](https://github.com/efiten/core-hunter/commit/efb3eeb96c542d7e21b73947fe2dffc2f5cbea5a))
* **web:** move the map from Leaflet to MapLibre, the app's map, at 2D parity ([#592](https://github.com/efiten/core-hunter/issues/592)) ([8def27e](https://github.com/efiten/core-hunter/commit/8def27eb97e307eef5cb83372300d494c29a49e5))


### Bug Fixes

* **app:** paint a 3D bar the tint of its own cell, and lower the style light ([#588](https://github.com/efiten/core-hunter/issues/588)) ([39172e1](https://github.com/efiten/core-hunter/commit/39172e1b4520e92b17b83480760f7f2a16a394ec))
* **web:** fetch the hunter roster per role, so a login shows real names and a logout drops them ([#598](https://github.com/efiten/core-hunter/issues/598)) ([4b28ee9](https://github.com/efiten/core-hunter/commit/4b28ee90bf432de1e408312e6b466e86a7e4b699))
* **web:** paint the open filter panel over the Locate readout and the node-position notice ([#597](https://github.com/efiten/core-hunter/issues/597)) ([aa8a304](https://github.com/efiten/core-hunter/commit/aa8a30447bfa8859f1d92439b2c1c937b4848680))


### Code Refactoring

* **web:** one watcher on #bar, and the open panels follow its growth ([#600](https://github.com/efiten/core-hunter/issues/600)) ([0cb6a51](https://github.com/efiten/core-hunter/commit/0cb6a5158f17d3d7170a0d863a1ee90a2e887303))


### Tests

* **app,web:** guard the picker block and the shared tokens against drift, and give the web the app's palette ([#601](https://github.com/efiten/core-hunter/issues/601)) ([88fc3de](https://github.com/efiten/core-hunter/commit/88fc3deef43525d286fb40b302f4b08190c2af6d))
* **web:** read Clear's effect off the newest request, not every request since a mark ([#614](https://github.com/efiten/core-hunter/issues/614)) ([c06da92](https://github.com/efiten/core-hunter/commit/c06da9241a5823586471741558bda8f12cafeb00))

## [1.21.0](https://github.com/efiten/core-hunter/compare/web-v1.20.0...web-v1.21.0) (2026-09-08)


### Features

* **app,web:** mark the About and What's new links that leave the app ([#589](https://github.com/efiten/core-hunter/issues/589)) ([f14d205](https://github.com/efiten/core-hunter/commit/f14d205e3964432f744368a6b777b71186ac518f))
* **app:** give auto-discover a duty floor from the airtime the last cycle spent ([#581](https://github.com/efiten/core-hunter/issues/581)) ([6450c3c](https://github.com/efiten/core-hunter/commit/6450c3c8979e25b6616de910ffd4b98f94675dd9))
* **app:** give the time window the map's presets ([#574](https://github.com/efiten/core-hunter/issues/574)) ([bfef541](https://github.com/efiten/core-hunter/commit/bfef541350eb79c3aa2c41ca91de0ed757400922))
* **landing,app,web:** link the FAQ from both About tabs, and give every question an anchor ([#580](https://github.com/efiten/core-hunter/issues/580)) ([ae1410c](https://github.com/efiten/core-hunter/commit/ae1410cc0ad12ca52738f06f8a4607da597df32d))


### Bug Fixes

* **app:** stop the parked tone that stood in for the bed while backgrounded ([#569](https://github.com/efiten/core-hunter/issues/569)) ([0d595f8](https://github.com/efiten/core-hunter/commit/0d595f8d71882e83aa2215c7b02cbba9dae26941))

## [1.20.0](https://github.com/efiten/core-hunter/compare/web-v1.19.0...web-v1.20.0) (2026-08-30)


### Features

* **app:** give the theme three states and a memory, and end the Settings tab ([#566](https://github.com/efiten/core-hunter/issues/566)) ([e67c319](https://github.com/efiten/core-hunter/commit/e67c3193dca73ac5dd7732dc0050ef5c8774ef94))
* **app:** keep the SNR the repeater heard us at ([#489](https://github.com/efiten/core-hunter/issues/489)) ([0cd0a7c](https://github.com/efiten/core-hunter/commit/0cd0a7c4a74f1b79465c7a3f488341c75a3bd52e))
* **app:** make every recorded reception audible, one instrument per type (+ sound tweaks) ([#470](https://github.com/efiten/core-hunter/issues/470)) ([6244c0f](https://github.com/efiten/core-hunter/commit/6244c0fa335ebf4d6101db063c2c67d4cf348f8c))
* **web:** gate the point layer, and say what an account opens ([#513](https://github.com/efiten/core-hunter/issues/513)) ([71856f1](https://github.com/efiten/core-hunter/commit/71856f1c42027b2eeeb5a21f53537976fb5925a3))


### Bug Fixes

* **app:** take the gate's coach marks out of #splash's stacking context ([#565](https://github.com/efiten/core-hunter/issues/565)) ([6fba59e](https://github.com/efiten/core-hunter/commit/6fba59e890971d85c6d9f269649b14183c8c23d3))

## [1.19.0](https://github.com/efiten/core-hunter/compare/web-v1.18.0...web-v1.19.0) (2026-08-29)


### Features

* **app,web,landing:** the 26 August design pass ([#541](https://github.com/efiten/core-hunter/issues/541)) ([5a04962](https://github.com/efiten/core-hunter/commit/5a049624e14191a632512091754556337ab1dd8e))

## [1.18.0](https://github.com/efiten/core-hunter/compare/web-v1.17.0...web-v1.18.0) (2026-08-29)


### Features

* **app:** remove Locate, rename its maths to geometry.js ([#540](https://github.com/efiten/core-hunter/issues/540)) ([6dd94ae](https://github.com/efiten/core-hunter/commit/6dd94ae8358ecf0d5b17904c70fccc995c0645ee))
* **app:** sweep the repeaters you can hear when no target is picked ([#484](https://github.com/efiten/core-hunter/issues/484)) ([7f2eafb](https://github.com/efiten/core-hunter/commit/7f2eafb06b75af869cdca959c616e2e0eeab1b57))

## [1.17.0](https://github.com/efiten/core-hunter/compare/web-v1.16.0...web-v1.17.0) (2026-08-28)


### Features

* **app:** name a trace reply after the node we pinged ([#483](https://github.com/efiten/core-hunter/issues/483)) ([04eded1](https://github.com/efiten/core-hunter/commit/04eded1708612b9462888e0d4925e0b4b5d285ef))
* **web:** name the picked target on the picker button ([#499](https://github.com/efiten/core-hunter/issues/499)) ([cabe596](https://github.com/efiten/core-hunter/commit/cabe5969eec5f3038ecbe3aa68d018b8af981464))


### Bug Fixes

* **web:** drop the hop notice from the map ([#508](https://github.com/efiten/core-hunter/issues/508)) ([ac925df](https://github.com/efiten/core-hunter/commit/ac925df2a26296f96e392be0a301001fde367777))

## [1.16.0](https://github.com/efiten/core-hunter/compare/web-v1.15.1...web-v1.16.0) (2026-08-26)


### Features

* **app:** search the target sheet by name or id prefix ([#477](https://github.com/efiten/core-hunter/issues/477)) ([c69c57c](https://github.com/efiten/core-hunter/commit/c69c57ca329f732e7457e4ff5b293b4ca9b851c8))
* **web,landing:** lead with mapping, and say where accounts come from ([#491](https://github.com/efiten/core-hunter/issues/491)) ([f9f326c](https://github.com/efiten/core-hunter/commit/f9f326c29ae4cf57cff0f589f30a7c82c1f1c2fa))
* **web,server:** ignore a sender from the map ([#500](https://github.com/efiten/core-hunter/issues/500)) ([1b62809](https://github.com/efiten/core-hunter/commit/1b6280983d8de66c79c836fefe1da77122b893c6))

## [1.15.1](https://github.com/efiten/core-hunter/compare/web-v1.15.0...web-v1.15.1) (2026-08-26)


### Documentation

* cut the four entries [#519](https://github.com/efiten/core-hunter/issues/519) could not reach ([#534](https://github.com/efiten/core-hunter/issues/534)) ([b47786c](https://github.com/efiten/core-hunter/commit/b47786c336b6079dcc2c24ea592ff83a86f77f4b))
* cut the release notes back to a glance ([#520](https://github.com/efiten/core-hunter/issues/520)) ([dd3d895](https://github.com/efiten/core-hunter/commit/dd3d8950bb6a8f462d43e13dd2bcf4d508216f17)), closes [#519](https://github.com/efiten/core-hunter/issues/519)

## [1.15.0](https://github.com/efiten/core-hunter/compare/web-v1.14.0...web-v1.15.0) (2026-08-26)


### Features

* **web,server:** tell a hunter when their member verification comes through ([#531](https://github.com/efiten/core-hunter/issues/531)) ([54981ca](https://github.com/efiten/core-hunter/commit/54981ca8c40788c8f63c27324308e93f23bd4a1d))

## [1.14.0](https://github.com/efiten/core-hunter/compare/web-v1.13.1...web-v1.14.0) (2026-08-26)


### Features

* **app,web,server:** filter receptions by sender-id class ([#528](https://github.com/efiten/core-hunter/issues/528)) ([f10b1ac](https://github.com/efiten/core-hunter/commit/f10b1ace28d7dc55cc80dfc051b2ff58e983aca7))

## [1.13.1](https://github.com/efiten/core-hunter/compare/web-v1.13.0...web-v1.13.1) (2026-08-26)


### Bug Fixes

* **web,app:** resolve the names in the target list, and mark the ids that cannot ([#526](https://github.com/efiten/core-hunter/issues/526)) ([9fe9067](https://github.com/efiten/core-hunter/commit/9fe906726cc7bca23cea3e8617983a7c25e9dc7b))
* **web,server:** say how far back the map reaches instead of "capped" ([#488](https://github.com/efiten/core-hunter/issues/488)) ([5a26e51](https://github.com/efiten/core-hunter/commit/5a26e51ce63675c6e9d703223806df6821850dad)), closes [#440](https://github.com/efiten/core-hunter/issues/440)

## [1.13.0](https://github.com/efiten/core-hunter/compare/web-v1.12.0...web-v1.13.0) (2026-08-25)


### Features

* **app,web:** keep the reception when the identity or the decode fails ([#478](https://github.com/efiten/core-hunter/issues/478)) ([0c2831a](https://github.com/efiten/core-hunter/commit/0c2831aa29d69be6da5e6fcb789d1977ffd93090))
* **app:** give the app the map's two reception filters ([#507](https://github.com/efiten/core-hunter/issues/507)) ([a5243b0](https://github.com/efiten/core-hunter/commit/a5243b067e2fb5995b6a6b378cb1afc1a9b39875))
* **web:** open the map on the last 30 days, not on All time ([#512](https://github.com/efiten/core-hunter/issues/512)) ([28802ac](https://github.com/efiten/core-hunter/commit/28802ac4f5892c5d3d611e295280a01cef49d533))
* **web:** put the secondary filters behind a Filters pill on a phone ([#467](https://github.com/efiten/core-hunter/issues/467)) ([36f100f](https://github.com/efiten/core-hunter/commit/36f100fb15787b36ed5984b9f5ea4ecd8ce8f5fc))


### Bug Fixes

* **web:** reload the map when Sender unknown is ticked ([#504](https://github.com/efiten/core-hunter/issues/504)) ([01c22aa](https://github.com/efiten/core-hunter/commit/01c22aa5ce7e9e45b0ed057a8beaa3fbacb32697))

## [1.12.0](https://github.com/efiten/core-hunter/compare/web-v1.11.0...web-v1.12.0) (2026-08-25)


### Features

* **app:** name the 1-byte path hash instead of showing no sender ([#522](https://github.com/efiten/core-hunter/issues/522)) ([9ad8389](https://github.com/efiten/core-hunter/commit/9ad83896d94772c12dd0c0b1eebeae3e71864329))

## [1.11.0](https://github.com/efiten/core-hunter/compare/web-v1.10.0...web-v1.11.0) (2026-08-25)


### Features

* **app,web:** locate from the whole signal field, not its centre of mass ([#516](https://github.com/efiten/core-hunter/issues/516)) ([4d9a947](https://github.com/efiten/core-hunter/commit/4d9a9471418966d0e4d86a7893d5b335cb0d9e7b)), closes [#454](https://github.com/efiten/core-hunter/issues/454)
* **server,web:** give a flood with no sender something to filter on ([#497](https://github.com/efiten/core-hunter/issues/497)) ([9362217](https://github.com/efiten/core-hunter/commit/93622172c842693b69db7496c082c40b00e0295a))


### Bug Fixes

* **app:** send the receptions that are waiting, radio or no radio ([#515](https://github.com/efiten/core-hunter/issues/515)) ([15f79ff](https://github.com/efiten/core-hunter/commit/15f79ff678cd7e600363c52f0f0aa4ba1ce9f8d7)), closes [#454](https://github.com/efiten/core-hunter/issues/454)
* **server,app:** stop one reception blocking every reception behind it ([#505](https://github.com/efiten/core-hunter/issues/505)) ([c49b87a](https://github.com/efiten/core-hunter/commit/c49b87accbfd047aaa1affc6dbdbbea0ab3419d2)), closes [#454](https://github.com/efiten/core-hunter/issues/454)
* **web,app:** make the map keep up with the drive ([#514](https://github.com/efiten/core-hunter/issues/514)) ([720da82](https://github.com/efiten/core-hunter/commit/720da82fb32431b36a52840a31f2677ea84c08a8)), closes [#454](https://github.com/efiten/core-hunter/issues/454)

## [1.10.0](https://github.com/efiten/core-hunter/compare/web-v1.9.2...web-v1.10.0) (2026-08-24)


### Features

* **server,web:** show a visitor everything that has been mapped ([#466](https://github.com/efiten/core-hunter/issues/466)) ([4dc885d](https://github.com/efiten/core-hunter/commit/4dc885d178e7e52965b96be5e59b8ca9bd05fb0f))
* **web:** give the map a settings sheet, so the bar can stop being the junk drawer ([#432](https://github.com/efiten/core-hunter/issues/432)) ([2c5f9d5](https://github.com/efiten/core-hunter/commit/2c5f9d5d2f9bfa523f4362c9f45a53325696d8bc))
* **web:** let the receptions ticker be placed and put away ([#473](https://github.com/efiten/core-hunter/issues/473)) ([6f744a3](https://github.com/efiten/core-hunter/commit/6f744a3dc17d24efda420bb196f28cd61fc8c23f))

## [1.9.2](https://github.com/efiten/core-hunter/compare/web-v1.9.1...web-v1.9.2) (2026-08-24)


### Performance Improvements

* **app:** stop rebuilding a render tick that cannot have changed ([#485](https://github.com/efiten/core-hunter/issues/485)) ([18aa6ca](https://github.com/efiten/core-hunter/commit/18aa6caaf045fff7ecfbfd61ae266070d1c6797d)), closes [#462](https://github.com/efiten/core-hunter/issues/462)

## [1.9.1](https://github.com/efiten/core-hunter/compare/web-v1.9.0...web-v1.9.1) (2026-08-23)


### Documentation

* **app,web:** write the release notes for what shipped since the backfill ([#460](https://github.com/efiten/core-hunter/issues/460)) ([ca1e31a](https://github.com/efiten/core-hunter/commit/ca1e31ae31ff1b38309f6368e5da01e68018207e))

## [1.9.0](https://github.com/efiten/core-hunter/compare/web-v1.8.2...web-v1.9.0) (2026-08-23)


### Features

* **app,web:** write release notes for readers, not from the commit log ([#435](https://github.com/efiten/core-hunter/issues/435)) ([8b70eaa](https://github.com/efiten/core-hunter/commit/8b70eaa4653d1ca5ffb15e8a874b2e1743981ae0))


### Bug Fixes

* **web:** stop node-position labels printing over each other ([#439](https://github.com/efiten/core-hunter/issues/439)) ([a31e34e](https://github.com/efiten/core-hunter/commit/a31e34eda489955d48bcdf6a5e3e52f3e2e3b814))

## [1.8.2](https://github.com/efiten/core-hunter/compare/web-v1.8.1...web-v1.8.2) (2026-08-22)


### Bug Fixes

* **web:** let Leaflet's own controls follow the theme ([#437](https://github.com/efiten/core-hunter/issues/437)) ([86c3ed1](https://github.com/efiten/core-hunter/commit/86c3ed17eebda1323b992a306970d40f30a26f77))
* **web:** let the position disclaimer go on a phone, and stay on a desktop ([#438](https://github.com/efiten/core-hunter/issues/438)) ([8cbd8d6](https://github.com/efiten/core-hunter/commit/8cbd8d6f6f8f8cd79c80ffe68d5c43dc7b4a1c4d))

## [1.8.1](https://github.com/efiten/core-hunter/compare/web-v1.8.0...web-v1.8.1) (2026-08-21)


### Bug Fixes

* **web:** say which way the node-position layer came up empty ([#445](https://github.com/efiten/core-hunter/issues/445)) ([afd9c13](https://github.com/efiten/core-hunter/commit/afd9c13570648281b7c2a8aa5ec18544e6ac161b)), closes [#376](https://github.com/efiten/core-hunter/issues/376)
* **web:** stop the onboarding tour covering the controls it is explaining ([#436](https://github.com/efiten/core-hunter/issues/436)) ([d9500d1](https://github.com/efiten/core-hunter/commit/d9500d11fd4bb90340869163b599f14162cc3608)), closes [#428](https://github.com/efiten/core-hunter/issues/428)


### Tests

* **app,web:** pin densityGrid's kernel, which nothing was holding ([#442](https://github.com/efiten/core-hunter/issues/442)) ([b1807dd](https://github.com/efiten/core-hunter/commit/b1807dde1ba4b70aa9997a5e64c8f77d74a95442)), closes [#370](https://github.com/efiten/core-hunter/issues/370)

## [1.8.0](https://github.com/efiten/core-hunter/compare/web-v1.7.0...web-v1.8.0) (2026-08-19)


### Features

* **app,web:** give the website an onboarding tour, and say what a hunter is ([#379](https://github.com/efiten/core-hunter/issues/379)) ([ea7bb21](https://github.com/efiten/core-hunter/commit/ea7bb21440613c15ab34728cde7dc71db71362a6)), closes [#316](https://github.com/efiten/core-hunter/issues/316) [#371](https://github.com/efiten/core-hunter/issues/371)
* **server,web:** draw node positions from the registry, not from what you heard ([#398](https://github.com/efiten/core-hunter/issues/398)) ([a4ac33b](https://github.com/efiten/core-hunter/commit/a4ac33b60e5062ca6697deb1cf514de7db52c923)), closes [#377](https://github.com/efiten/core-hunter/issues/377)


### Bug Fixes

* **web:** put the bar's popovers back above the receptions ticker ([#417](https://github.com/efiten/core-hunter/issues/417)) ([c4e13c7](https://github.com/efiten/core-hunter/commit/c4e13c79e6749ef872523345ba263c4096c9433d))

## [1.7.0](https://github.com/efiten/core-hunter/compare/web-v1.6.0...web-v1.7.0) (2026-08-19)


### Features

* **app,web:** make the receptions ticker readable at a glance ([#404](https://github.com/efiten/core-hunter/issues/404)) ([c48a974](https://github.com/efiten/core-hunter/commit/c48a9748c5aee14b87e13e4f0374609e45546070)), closes [#322](https://github.com/efiten/core-hunter/issues/322)

## [1.6.0](https://github.com/efiten/core-hunter/compare/web-v1.5.0...web-v1.6.0) (2026-08-18)


### Features

* **app,web:** show what changed in a release behind a version badge ([#363](https://github.com/efiten/core-hunter/issues/363)) ([3a3dcf1](https://github.com/efiten/core-hunter/commit/3a3dcf128502790e5e1ecda0b3a3a0808a143752)), closes [#284](https://github.com/efiten/core-hunter/issues/284)


### Bug Fixes

* **web:** hide Locate until the role is known ([#393](https://github.com/efiten/core-hunter/issues/393)) ([412daa4](https://github.com/efiten/core-hunter/commit/412daa4ef2096bfc098ff83208782379969dfaa2)), closes [#270](https://github.com/efiten/core-hunter/issues/270)
* **web:** keep bar popovers on screen whatever the toggle's position ([#385](https://github.com/efiten/core-hunter/issues/385)) ([29ce125](https://github.com/efiten/core-hunter/commit/29ce1258113e0cbc94d6688433885e64eccb446a)), closes [#372](https://github.com/efiten/core-hunter/issues/372)
* **web:** keep node positions out of the Locate focus view ([#391](https://github.com/efiten/core-hunter/issues/391)) ([7eb0f6c](https://github.com/efiten/core-hunter/commit/7eb0f6c16055b01a254474bdb774df8bf582958e)), closes [#390](https://github.com/efiten/core-hunter/issues/390)
* **web:** keep the receptions ticker off the bar's last row ([#388](https://github.com/efiten/core-hunter/issues/388)) ([92addc4](https://github.com/efiten/core-hunter/commit/92addc49e3a4952a0d83c3bd109b3688f86ef869)), closes [#386](https://github.com/efiten/core-hunter/issues/386)

## [1.5.0](https://github.com/efiten/core-hunter/compare/web-v1.4.0...web-v1.5.0) (2026-08-15)


### Features

* **app,web:** carry the decoder's full packet-type set in the filter chips ([#343](https://github.com/efiten/core-hunter/issues/343)) ([e924935](https://github.com/efiten/core-hunter/commit/e924935728c677241dafe369ef18508223a9c339))
* **app,web:** extend the weak end of the RSSI scale below -110 dBm ([#344](https://github.com/efiten/core-hunter/issues/344)) ([29b1015](https://github.com/efiten/core-hunter/commit/29b101542f40857b99da3d299970de2f5f7b6e85))


### Bug Fixes

* **web:** hold a name-resolution redraw while a popup is open ([#354](https://github.com/efiten/core-hunter/issues/354)) ([369ddcf](https://github.com/efiten/core-hunter/commit/369ddcf8befb0b645f4e6e8f6caefc2822275a56))
* **web:** keep the map painted while a pan/zoom redraw is in flight ([#350](https://github.com/efiten/core-hunter/issues/350)) ([fcb32d0](https://github.com/efiten/core-hunter/commit/fcb32d0b623f7aeefac2dd66c9fd5f4bf80cbe48))
* **web:** stop filters.js and map.js racing — the page could die on load ([#361](https://github.com/efiten/core-hunter/issues/361)) ([caff818](https://github.com/efiten/core-hunter/commit/caff818e66220c2b09a50e3b8a1943b161e9c036))


### Documentation

* **web:** record what the ?v= buster covers, and the nginx policy it leans on ([#360](https://github.com/efiten/core-hunter/issues/360)) ([e21b209](https://github.com/efiten/core-hunter/commit/e21b20976ddb3147ec9971f876494d375ba4d33f))


### Tests

* **web:** close two diagnosed e2e flake sources — boot-window clicks and the per-test CDN fetch ([#352](https://github.com/efiten/core-hunter/issues/352)) ([fa9bec2](https://github.com/efiten/core-hunter/commit/fa9bec2412ccec2a609f9639594e8eff2ea19d8d))
* **web:** pin app&lt;-&gt;web parity for the duplicated modules ([#238](https://github.com/efiten/core-hunter/issues/238) option 2) ([#359](https://github.com/efiten/core-hunter/issues/359)) ([473e84e](https://github.com/efiten/core-hunter/commit/473e84e9293309bf8c2feefa42b4bb427bf990c3))

## [1.4.0](https://github.com/efiten/core-hunter/compare/web-v1.3.2...web-v1.4.0) (2026-08-08)


### Features

* **web:** generalize the target-list picker to the hunter filter ([#290](https://github.com/efiten/core-hunter/issues/290)) ([#313](https://github.com/efiten/core-hunter/issues/313)) ([8e34c51](https://github.com/efiten/core-hunter/commit/8e34c51eeccd21e75e369475fc575e66b9cf6658))

## [1.3.2](https://github.com/efiten/core-hunter/compare/web-v1.3.1...web-v1.3.2) (2026-08-08)


### Bug Fixes

* **web:** merge sender-picker rows for one node across id prefixes ([#331](https://github.com/efiten/core-hunter/issues/331)) ([#332](https://github.com/efiten/core-hunter/issues/332)) ([116c1a4](https://github.com/efiten/core-hunter/commit/116c1a407906bef6c7dfdb2fffe3cdd7157dd7f0))

## [1.3.1](https://github.com/efiten/core-hunter/compare/web-v1.3.0...web-v1.3.1) (2026-07-29)


### Bug Fixes

* refuse ambiguous prefixes and consult sender_kind on both sides ([#295](https://github.com/efiten/core-hunter/issues/295), [#296](https://github.com/efiten/core-hunter/issues/296)) ([#325](https://github.com/efiten/core-hunter/issues/325)) ([55a026f](https://github.com/efiten/core-hunter/commit/55a026fbc1bf8c213ce76d582620d596cd343f9b))
* **web:** reachable picker rows, live prefix input, honest guest range ([#298](https://github.com/efiten/core-hunter/issues/298), [#299](https://github.com/efiten/core-hunter/issues/299), [#300](https://github.com/efiten/core-hunter/issues/300)) ([#327](https://github.com/efiten/core-hunter/issues/327)) ([b5a552e](https://github.com/efiten/core-hunter/commit/b5a552ea362b81c884affbd51e9084cdbfbace1c))


### Continuous Integration

* add an eslint no-undef pass over app, web and nameresolver ([#303](https://github.com/efiten/core-hunter/issues/303)) ([#324](https://github.com/efiten/core-hunter/issues/324)) ([0eafdca](https://github.com/efiten/core-hunter/commit/0eafdca066e9728457d1da400c405fd4198f4f00))


### Tests

* **web:** route every spec through the shared e2e fixture ([#304](https://github.com/efiten/core-hunter/issues/304)) ([#329](https://github.com/efiten/core-hunter/issues/329)) ([d89b9eb](https://github.com/efiten/core-hunter/commit/d89b9ebfcf9e1debd5594e1b38b8bdfc0038bb5d))

## [1.3.0](https://github.com/efiten/core-hunter/compare/web-v1.2.1...web-v1.3.0) (2026-07-27)


### Features

* node-position layer — advertised positions vs. the RSSI estimate (app + web) ([#272](https://github.com/efiten/core-hunter/issues/272)) ([0c21df5](https://github.com/efiten/core-hunter/commit/0c21df553776034c9b461678d6ca16156d99f44f))
* **web,server:** browsable multi-select target-list picker ([#223](https://github.com/efiten/core-hunter/issues/223)) ([#288](https://github.com/efiten/core-hunter/issues/288)) ([184712b](https://github.com/efiten/core-hunter/commit/184712b101aa84a3aaf0b5adb2898c56f1daacef))
* **web:** add a live reception ticker, two-way synced with the map ([#224](https://github.com/efiten/core-hunter/issues/224)) ([#287](https://github.com/efiten/core-hunter/issues/287)) ([8165140](https://github.com/efiten/core-hunter/commit/8165140c99acf4db590997328eba243f62dea22c))
* **web:** Grafana-style time-range picker with relative ranges ([#285](https://github.com/efiten/core-hunter/issues/285)) ([#289](https://github.com/efiten/core-hunter/issues/289)) ([3270463](https://github.com/efiten/core-hunter/commit/3270463a84a5f272c943436ea7ccf91386455fbe))

## [1.2.1](https://github.com/efiten/core-hunter/compare/web-v1.2.0...web-v1.2.1) (2026-07-26)


### Bug Fixes

* **web:** add favicons to all four web entry points ([#234](https://github.com/efiten/core-hunter/issues/234)) ([#263](https://github.com/efiten/core-hunter/issues/263)) ([2e39fb9](https://github.com/efiten/core-hunter/commit/2e39fb9afe9f9f61917820e89a80c591d8b49510))
* **web:** match app's filter-chip visual language ([#225](https://github.com/efiten/core-hunter/issues/225)) ([#286](https://github.com/efiten/core-hunter/issues/286)) ([a7a41f4](https://github.com/efiten/core-hunter/commit/a7a41f407acd379a1b2977e827e3794ff86989fa))


### Miscellaneous Chores

* **web:** drop the unserved web/landing copy of the homepage ([#291](https://github.com/efiten/core-hunter/issues/291)) ([8c5f979](https://github.com/efiten/core-hunter/commit/8c5f979cf49d48ee2d018743ba40a455d3a4861b))

## [1.2.0](https://github.com/efiten/core-hunter/compare/web-v1.1.0...web-v1.2.0) (2026-07-13)


### Features

* **web:** expand #f-hunter to a multi-row listbox on focus ([#244](https://github.com/efiten/core-hunter/issues/244)) ([30ea9b0](https://github.com/efiten/core-hunter/commit/30ea9b04b0dd3c52971540b5adbced4ccffba412))


### Bug Fixes

* **app,web:** locate disclaimer, glossary, and copy parity ([#174](https://github.com/efiten/core-hunter/issues/174)) ([#227](https://github.com/efiten/core-hunter/issues/227)) ([41e1456](https://github.com/efiten/core-hunter/commit/41e1456eaf886350f534c91f7c0eb174010a4f14))
* **web:** fit the map to today's data on load instead of a Belgium-ish default ([#222](https://github.com/efiten/core-hunter/issues/222)) ([4ea1bb1](https://github.com/efiten/core-hunter/commit/4ea1bb1eaf51602cd6e94890596add3c88ef1fb0)), closes [#218](https://github.com/efiten/core-hunter/issues/218)
* **web:** stop persisting from/to date filter in localStorage ([#221](https://github.com/efiten/core-hunter/issues/221)) ([5bc0d30](https://github.com/efiten/core-hunter/commit/5bc0d3070a54eef3f488855502726e8cabad9107)), closes [#217](https://github.com/efiten/core-hunter/issues/217)

## [1.1.0](https://github.com/efiten/core-hunter/compare/web-v1.0.1...web-v1.1.0) (2026-07-11)


### Features

* **app:** Mesh-Hunter onboarding splash + display-name rename ([#202](https://github.com/efiten/core-hunter/issues/202)) ([c1d75c1](https://github.com/efiten/core-hunter/commit/c1d75c19ae85b32d0ded6aff687a0878864aaa9e))

## [1.0.1](https://github.com/efiten/core-hunter/compare/web-v1.0.0...web-v1.0.1) (2026-07-04)


### Bug Fixes

* **web:** only load Matomo on production hosts (not localhost/CI) ([1c70a7a](https://github.com/efiten/core-hunter/commit/1c70a7a85145bc688c2e21dc27d19dd457cb8294))


### Miscellaneous Chores

* add cookieless Matomo analytics to landing/map/app ([9b06bad](https://github.com/efiten/core-hunter/commit/9b06bad91e7fa8f3ce3de16f14c4dd04b23d6e36))

## [1.0.0](https://github.com/efiten/core-hunter/compare/web-v0.6.0...web-v1.0.0) (2026-07-04)


### Features

* **web:** login, role-aware map, admin page, and mesh-hunter.eu landing (v1.0) ([1be0c58](https://github.com/efiten/core-hunter/commit/1be0c58f8acfebe7603d685f1750ea71d44f9ab3))

## [0.6.0](https://github.com/efiten/core-hunter/compare/web-v0.5.0...web-v0.6.0) (2026-07-03)


### Features

* web filter parity with the app (packet-type + direct-only via hops) ([#170](https://github.com/efiten/core-hunter/issues/170)) ([3ce0640](https://github.com/efiten/core-hunter/commit/3ce0640def61afe4fb0331c2ab2e5dfb6a3ffaec))


### Bug Fixes

* **web:** CS-layer toggle clears reliably; add Clear button + sender-name hover ([#171](https://github.com/efiten/core-hunter/issues/171)) ([4594d75](https://github.com/efiten/core-hunter/commit/4594d75062375657c7cc6187b2f0610e55baf790))

## [0.5.0](https://github.com/efiten/core-hunter/compare/web-v0.4.1...web-v0.5.0) (2026-07-02)


### Features

* lift the 5000-point cap — paged points fetch (map 25k, Locate all) ([#160](https://github.com/efiten/core-hunter/issues/160)) ([0a1413b](https://github.com/efiten/core-hunter/commit/0a1413b5a027de4417ca31a576b0c1e01f3efa7a))
* nameresolver — standalone SF7 name resolver + web multi-resolver support ([#156](https://github.com/efiten/core-hunter/issues/156)) ([a574d8a](https://github.com/efiten/core-hunter/commit/a574d8af0b0f250bee52cd7a24b751280eaf8bd5))
* show SF7/SF8 node counts in the website top bar ([#158](https://github.com/efiten/core-hunter/issues/158)) ([819f4b3](https://github.com/efiten/core-hunter/commit/819f4b3093b5e0f6d372745778d6c54a6821bcbe))
* **web:** complete the Locate legend toggle (style + e2e test) ([#161](https://github.com/efiten/core-hunter/issues/161)) ([1c98734](https://github.com/efiten/core-hunter/commit/1c9873436266d92e2aec94cac1ed72e18bb5e8a1))
* **web:** reflect all settings in the URL and persist them ([#135](https://github.com/efiten/core-hunter/issues/135)) ([2b75f6f](https://github.com/efiten/core-hunter/commit/2b75f6fd466addd1b98aecbc0f8d7dc9f19e99ea)), closes [#134](https://github.com/efiten/core-hunter/issues/134)


### Bug Fixes

* **web:** map starts in hex mode by default ([#152](https://github.com/efiten/core-hunter/issues/152)) ([6794d77](https://github.com/efiten/core-hunter/commit/6794d77939eb32978c239dee11128028130cddb6))

## [0.4.1](https://github.com/efiten/core-hunter/compare/web-v0.4.0...web-v0.4.1) (2026-07-01)


### Documentation

* dedupe release changelogs (drop merge-commit duplicates) ([#70](https://github.com/efiten/core-hunter/issues/70)) ([10d0528](https://github.com/efiten/core-hunter/commit/10d0528017a72cdc4db530dafaf157a37bb7487f))

## [0.4.0](https://github.com/efiten/core-hunter/compare/web-v0.3.0...web-v0.4.0) (2026-07-01)


### Features

* CoreScope mobile-observer points as two optional map layers (adverts/relays) ([aa411fd](https://github.com/efiten/core-hunter/commit/aa411fdab14d4124d2474f93fa59874bc76f7836)), closes [#60](https://github.com/efiten/core-hunter/issues/60)
* identify every zero-hop node (advert + discover) by ID + role, resolve name via API ([3728f26](https://github.com/efiten/core-hunter/commit/3728f262d84fbeab984d130e0979422326532db9)), closes [#41](https://github.com/efiten/core-hunter/issues/41)
* Locate merges CoreScope sightings + focus-mode hides other points ([ad36014](https://github.com/efiten/core-hunter/commit/ad360145d820d6fea0f98c1b53bb18143d871c9e)), closes [#62](https://github.com/efiten/core-hunter/issues/62)
* **web:** live Locate layer — centroid, heatmap, outliers, polling ([bed8936](https://github.com/efiten/core-hunter/commit/bed89367e9410853ec0c37adc329a087e9ec4675))
* **web:** Locate — show strongest-reception marker alongside centroid ([03139db](https://github.com/efiten/core-hunter/commit/03139db5624b0a7f72a2177abe762135bc088495))
* **web:** Locate button + info-card scaffolding ([7f0cffa](https://github.com/efiten/core-hunter/commit/7f0cffabfb5fd57cf42c20aa745ce70f24b775e5))
* **web:** locate.js convergence + encirclement stats ([02f2ed9](https://github.com/efiten/core-hunter/commit/02f2ed9e05d798d638baacf6377407f801d2ecbe))
* **web:** locate.js core math + web vitest harness ([c80df52](https://github.com/efiten/core-hunter/commit/c80df52fcd4f64711e92d86217757cb6a3318027))
* **web:** locate.js geographic outlier rejection ([2718b19](https://github.com/efiten/core-hunter/commit/2718b19789fc45a974691ef40326ba08075bc59a))
* **web:** locate.js RSSI-weighted kernel-density heatmap ([e9b7a79](https://github.com/efiten/core-hunter/commit/e9b7a7991a658ad74068181b0657ca8a6465308a))
* **web:** locate() orchestrator ([0f5fb3f](https://github.com/efiten/core-hunter/commit/0f5fb3fedd6fdc810ceab7ab72f7474e7b2db86c))
* **web:** point popup shows sender ID + a 'Locate this sender' button ([62d3de7](https://github.com/efiten/core-hunter/commit/62d3de76e23c25086108caa1eb75c9e31698324f)), closes [#58](https://github.com/efiten/core-hunter/issues/58)


### Bug Fixes

* **web:** address final-review findings on Locate ([375deeb](https://github.com/efiten/core-hunter/commit/375deebbebe4889f3b728c07431065ec4e3a1464))
* **web:** Locate — dedupe stationary clusters (10m) + 20km outlier floor ([76005b1](https://github.com/efiten/core-hunter/commit/76005b1b6004be309ebf3fd327c2d1fe873230d6)), closes [#33](https://github.com/efiten/core-hunter/issues/33)
* **web:** Locate — linear-power RSSI weighting with -55 dBm cap ([d0e7382](https://github.com/efiten/core-hunter/commit/d0e7382bd2f44eedbe8c7dc9b18ff1b67d1ee818))
* **web:** pad density grid by 3-sigma so the heatmap border is transparent ([f92d614](https://github.com/efiten/core-hunter/commit/f92d61424487d68f2e85936dc2985cedd89bd437)), closes [#39](https://github.com/efiten/core-hunter/issues/39)
* **web:** remove heatmap rectangle artifact + e2e for filter bar & toggles ([6f2fe5e](https://github.com/efiten/core-hunter/commit/6f2fe5eae83eba95bb062cae94d8607f50b6fabc)), closes [#37](https://github.com/efiten/core-hunter/issues/37)


### Tests

* **web:** Playwright E2E harness + Locate suite; run web in CI ([205cd47](https://github.com/efiten/core-hunter/commit/205cd478f74de2bbf25f16cf2367cec8b373618b)), closes [#35](https://github.com/efiten/core-hunter/issues/35)
* **web:** scope vitest to *.test.js so it ignores the Playwright e2e specs ([e7d0617](https://github.com/efiten/core-hunter/commit/e7d0617c897a7d95d84c3d59464137f91d7500e8))


### Miscellaneous Chores

* **web:** gitignore dev-only vitest harness artifacts ([d866ec2](https://github.com/efiten/core-hunter/commit/d866ec2b3435b711fe48ad92c144cccdaa14aa70))

## [0.3.0](https://github.com/efiten/core-hunter/compare/web-v0.2.0...web-v0.3.0) (2026-06-30)


### Features

* **app,web:** resolve node names from CoreScope for full-pubkey senders ([197fc5a](https://github.com/efiten/core-hunter/commit/197fc5a399f6655c240951cea086bf56d891fcd1))

## [0.2.0](https://github.com/efiten/core-hunter/compare/web-v0.1.0...web-v0.2.0) (2026-06-30)


### Features

* analysis website — multi-hunter map at map.on8ar.eu ([#19](https://github.com/efiten/core-hunter/issues/19)) ([42465fb](https://github.com/efiten/core-hunter/commit/42465fb4226677439b5a86d420cb990847b6334d))
* **server,web:** expose server version via /api/version and show it on the site ([c4cde9d](https://github.com/efiten/core-hunter/commit/c4cde9d3e55dc9f193eb0c0df62497e5b34b187c))
* **web:** add light/dark theme toggle ([58f5bfe](https://github.com/efiten/core-hunter/commit/58f5bfe69881797921c8c39d4956c950a7cd9d3b))
* **web:** version the analysis site as its own release-please component ([be038ed](https://github.com/efiten/core-hunter/commit/be038ed374c90be311736ca78f95353427b7d008))


### Bug Fixes

* **web:** default timeframe to today and open native picker on click ([1de7bc3](https://github.com/efiten/core-hunter/commit/1de7bc33af66a1f2551652cf30b87932fd91636b))
