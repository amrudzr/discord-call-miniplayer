'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniplayerAPI', {
  sendAction: (action) => ipcRenderer.send('miniplayer:action', action),
  startDrag: () => ipcRenderer.send('miniplayer:drag-start'),
  stopDrag: () => ipcRenderer.send('miniplayer:drag-stop'),
  startResize: () => ipcRenderer.send('miniplayer:resize-start'),
  stopResize: () => ipcRenderer.send('miniplayer:resize-stop'),
  resetSize: () => ipcRenderer.send('miniplayer:resize-reset'),
  requestVideoResync: () => ipcRenderer.send('webrtc:resync'),
  setOpacity: (value) => ipcRenderer.send('miniplayer:set-opacity', value),
  setShowVideo: (enabled) => ipcRenderer.send('miniplayer:set-show-video', enabled),
  switchVideo: (delta) => ipcRenderer.send('miniplayer:switch-video', delta),
  setSettingsOpen: (open) => ipcRenderer.send('miniplayer:set-settings-open', open),
  setMoreOpen: (open) => ipcRenderer.send('miniplayer:set-more-open', open),
  updateShortcut: (key, accelerator) =>
    ipcRenderer.send('miniplayer:update-shortcut', { key, accelerator }),
  resetShortcuts: () => ipcRenderer.send('miniplayer:reset-shortcuts'),
  setPinAllDesktops: (enabled) => ipcRenderer.send('miniplayer:set-pin-all-desktops', enabled),
  syncContentHeight: (extraHeight) => ipcRenderer.send('miniplayer:sync-content-height', extraHeight),
  updateSetting: (key, value) => ipcRenderer.send('miniplayer:update-setting', { key, value }),
  queryFeature: (name) => ipcRenderer.send('miniplayer:query-feature', { name }),
  requestState: () => ipcRenderer.send('miniplayer:request-state'),

  onFeatureResult: (callback) => {
    const handler = (_e, payload) => callback(payload);
    ipcRenderer.on('miniplayer:feature-result', handler);
    return () => ipcRenderer.removeListener('miniplayer:feature-result', handler);
  },

  // WebRTC one-time signaling
  sendWebRTCAnswer: (answer) => ipcRenderer.send('webrtc:answer', answer),
  sendWebRTCIce: (candidate) => ipcRenderer.send('webrtc:ice', candidate),
  onWebRTCOffer: (callback) => {
    const handler = (_e, offer) => callback(offer);
    ipcRenderer.on('webrtc:offer', handler);
    return () => ipcRenderer.removeListener('webrtc:offer', handler);
  },
  onWebRTCIce: (callback) => {
    const handler = (_e, candidate) => callback(candidate);
    ipcRenderer.on('webrtc:ice', handler);
    return () => ipcRenderer.removeListener('webrtc:ice', handler);
  },
  onWebRTCStop: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('webrtc:stop', handler);
    return () => ipcRenderer.removeListener('webrtc:stop', handler);
  },
  onState: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('miniplayer:state', handler);
    return () => ipcRenderer.removeListener('miniplayer:state', handler);
  },
});
