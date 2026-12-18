// Storage for downloaded movies. Shared by the pages and the service worker.
// "items" holds one record per download; "chunks" holds the video in 4 MB pieces.
(function (g) {
  var NAME = 'hemora-offline';
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
      };
      req.onsuccess = function () {
        req.result.onversionchange = function () { req.result.close(); dbPromise = null; };
        resolve(req.result);
      };
      req.onerror = function () { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  function run(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(store, mode);
        var result;
        try { result = fn(tx.objectStore(store)); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(result && 'result' in result ? result.result : undefined); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  g.HemoraDB = {
    getItem: function (id) { return run('items', 'readonly', function (s) { return s.get(id); }); },
    listItems: function () { return run('items', 'readonly', function (s) { return s.getAll(); }); },
    putItem: function (item) { return run('items', 'readwrite', function (s) { return s.put(item); }); },
    putChunk: function (id, index, blob) { return run('chunks', 'readwrite', function (s) { return s.put(blob, [id, index]); }); },
    getChunk: function (id, index) { return run('chunks', 'readonly', function (s) { return s.get([id, index]); }); },
    chunkIndexes: function (id) {
      return run('chunks', 'readonly', function (s) { return s.getAllKeys(IDBKeyRange.bound([id, 0], [id, Infinity])); })
        .then(function (keys) { return (keys || []).map(function (k) { return k[1]; }); });
    },
    deleteItem: function (id) {
      return run('chunks', 'readwrite', function (s) { return s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])); })
        .then(function () { return run('items', 'readwrite', function (s) { return s.delete(id); }); });
    }
  };
})(typeof self !== 'undefined' ? self : window);
