# Release checklist

- [ ] Update version in `manifest.json` and `package.json`
- [ ] Run `npm install`
- [ ] Run `npm run build`
- [ ] Test on a clean test vault
- [ ] Test sidebar, embeds, playlist playback, repeat, shuffle, queue, seek, volume, sleep timer
- [ ] Test a YouTube video and playlist link on desktop and phone (no error 153)
- [ ] With a YouTube link open, test play/pause, next, previous, stop, volume and sleep timer on desktop and phone
- [ ] Verify no console errors
- [ ] Add screenshots and update changelog
- [ ] For a major version, mark it as a major update in the changelog, README installation section, troubleshooting notes and release notes
- [ ] Commit, then push a tag equal to the version (no `v`): the Release workflow builds and publishes it. Do not upload files by hand
