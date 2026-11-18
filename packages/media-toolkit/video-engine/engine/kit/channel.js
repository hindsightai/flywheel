// The video's channel on screen: channelName() and channelHandle() give the name and @handle of the channel the
// project builds for (script.py's CHANNEL, written to timeline.json; name and handle from engine/channels.json, which
// render.js puts in window.CHANNEL). A scene that shows the channel (an end card, a sign-off, a watermark) draws these
// and never a typed-in name, so a renamed channel shows its new name from the next build.
'use strict';

function channelInfo() {
  const c = window.CHANNEL;
  if (!c || typeof c.name !== 'string' || typeof c.handle !== 'string') {
    throw new Error('channelName()/channelHandle(): this build has no channel (timeline.json from before the channel '
      + 'field); run ./build.sh again so voice.py rewrites it');
  }
  return c;
}

// 'Sample Mysteries', 'Example Explainers'
function channelName() { return channelInfo().name; }

// '@SampleMysteries', '@ExampleExplainersHQ'
function channelHandle() { return channelInfo().handle; }
