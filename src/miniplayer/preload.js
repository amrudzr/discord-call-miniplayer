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
  setCompact: (compact) => ipcRenderer.send('miniplayer:set-compact', compact),
  setShowVideo: (enabled) => ipcRenderer.send('miniplayer:set-show-video', enabled),
  setHideOwnVideo: (hidden) => ipcRenderer.send('miniplayer:set-hide-own-video', hidden),
  setVideoFit: (fit) => ipcRenderer.send('miniplayer:set-video-fit', fit),
  switchVideo: (delta) => ipcRenderer.send('miniplayer:switch-video', delta),
  setSettingsOpen: (open) => ipcRenderer.send('miniplayer:set-settings-open', open),
  setShortcutsOpen: (open) => ipcRenderer.send('miniplayer:set-shortcuts-open', open),
  updateShortcut: (key, accelerator) =>
    ipcRenderer.send('miniplayer:update-shortcut', { key, accelerator }),
  resetShortcuts: () => ipcRenderer.send('miniplayer:reset-shortcuts'),
  setPinAllDesktops: (enabled) => ipcRenderer.send('miniplayer:set-pin-all-desktops', enabled),
  requestState: () => ipcRenderer.send('miniplayer:request-state'),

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
