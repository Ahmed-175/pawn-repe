const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pawn', {
  kind: 'electron',
  listRepertoires: () => ipcRenderer.invoke('pawn:listRepertoires'),
  createRepertoire: (input) => ipcRenderer.invoke('pawn:createRepertoire', input),
  updateRepertoire: (id, patch) => ipcRenderer.invoke('pawn:updateRepertoire', id, patch),
  deleteRepertoire: (id) => ipcRenderer.invoke('pawn:deleteRepertoire', id),
  duplicateRepertoire: (id) => ipcRenderer.invoke('pawn:duplicateRepertoire', id),
  getNodes: (repertoireId) => ipcRenderer.invoke('pawn:getNodes', repertoireId),
  getAllNodes: () => ipcRenderer.invoke('pawn:getAllNodes'),
  addLine: (repertoireId, moves) => ipcRenderer.invoke('pawn:addLine', repertoireId, moves),
  deleteNode: (nodeId) => ipcRenderer.invoke('pawn:deleteNode', nodeId),
  getVariationStats: (repertoireId, lineKey) => ipcRenderer.invoke('pawn:getVariationStats', repertoireId, lineKey),
  recordVariationAttempt: (repertoireId, lineKey, outcome) => ipcRenderer.invoke('pawn:recordVariationAttempt', repertoireId, lineKey, outcome),
  engineAnalyze: (fen, depth) => ipcRenderer.invoke('pawn:engineAnalyze', fen, depth),
  engineStatus: () => ipcRenderer.invoke('pawn:engineStatus'),
  pickPgnText: () => ipcRenderer.invoke('pawn:pickPgnText'),
  savePgnText: (defaultName, content) => ipcRenderer.invoke('pawn:savePgnText', defaultName, content),
  exportBackup: (input) => ipcRenderer.invoke('pawn:exportBackup', input),
  inspectBackup: () => ipcRenderer.invoke('pawn:inspectBackup'),
  restoreBackup: (mode) => ipcRenderer.invoke('pawn:restoreBackup', mode),
});
