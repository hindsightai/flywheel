// The video's channel on screen: channelName() and channelHandle() give the name and @handle of the channel the
// project builds for (the team's channel.json, or an example channel that script.py names with CHANNEL; voice.py
// writes them to timeline.json and render.js puts them in window.CHANNEL). A scene that shows the channel (an end
// card, a sign-off, a watermark) draws these and never a typed-in name, so a renamed channel shows its new name from
// the next build.
'use strict';

function channelInfo() {
  const c = window.CHANNEL;
  if (!c || typeof c.name !== 'string' || typeof c.handle !== 'string') {
    throw new Error('channelName()/channelHandle(): this build has no channel (timeline.json from before the channel '
      + 'field); run ./build.sh again so voice.py rewrites it');
  }
  if (!c.name) {
    throw new Error('channelName()/channelHandle(): the channel has no name. Write the team\'s channel.json, with '
      + '"name" and "handle", in the folder that holds the projects (video-engine README, Channel)');
  }
  return c;
}

// 'Sample Mysteries', 'Example Explainers'
function channelName() { return channelInfo().name; }

// '@SampleMysteries', '@ExampleExplainersHQ'
function channelHandle() { return channelInfo().handle; }
