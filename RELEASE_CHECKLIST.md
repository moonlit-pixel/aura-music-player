# Release checklist

- [ ] Update version in `manifest.json` and `package.json`
- [ ] Run `npm install`
- [ ] Run `npm run build`
- [ ] Test on a clean test vault
- [ ] Test sidebar, embeds, playlist playback, repeat, shuffle, queue, seek, volume, sleep timer
- [ ] Verify no console errors
- [ ] Add screenshots and update changelog
- [ ] Commit, then push a tag equal to the version (no `v`): the Release workflow builds and publishes it. Do not upload files by hand
