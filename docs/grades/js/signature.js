/**
 * docs/js/signature.js
 * HiDPI Signature Studio with Undo stack, pen thickness selector, baseline guide,
 * auto-trim whitespace, adjustable paper-cleanup threshold, and complete shared-PC reset.
 */
(function (global) {
  'use strict';

  var LOGICAL_W = 460;
  var LOGICAL_H = 160;
  var MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB raw image limit before canvas downscale

  var canvas = null;
  var ctx = null;
  var dpr = 1;
  var drawing = false;
  var strokes = [];
  var redoStack = [];
  var currentStroke = null;
  var uploadedImg = null;
  var penWidth = 2.6;
  var sigDataUrl = '';
  var savedServerDataUrl = '';

  function syncPaperCleanupVisibility() {
    var row = document.getElementById('sigPaperCleanupRow');
    if (row) row.classList.toggle('hidden', !uploadedImg);
  }

  function init() {
    canvas = document.getElementById('sigCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    setupHiDpi();

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerEnd);
    canvas.addEventListener('pointercancel', onPointerEnd);
    canvas.addEventListener('pointerleave', onPointerEnd);

    var clearBtn = document.getElementById('sigClearBtn');
    var undoBtn = document.getElementById('sigUndoBtn');
    var redoBtn = document.getElementById('sigRedoBtn');
    var fileInput = document.getElementById('sigFileInput');
    var removeWhiteCb = document.getElementById('sigRemoveWhite');
    var threshInput = document.getElementById('sigWhiteThreshold');
    var penGroup = document.getElementById('sigPenWidthGroup');

    if (clearBtn) clearBtn.addEventListener('click', clearCanvas);
    if (undoBtn) undoBtn.addEventListener('click', undoStroke);
    if (redoBtn) redoBtn.addEventListener('click', redoStroke);

    // Keyboard shortcuts: Ctrl+Z / Cmd+Z (Undo) and Ctrl+Y / Cmd+Shift+Z (Redo) on Sign Docs
    document.addEventListener('keydown', function (e) {
      if (!global.PortalApi || global.PortalApi.state.activeView !== 'signing') return;
      var tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      var key = String(e.key || '').toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (strokes.length) { e.preventDefault(); undoStroke(); }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (redoStack.length) { e.preventDefault(); redoStroke(); }
      }
    });
    if (fileInput) fileInput.addEventListener('change', handleFileSelect);
    if (removeWhiteCb) removeWhiteCb.addEventListener('change', refreshPreview);
    if (threshInput) {
      threshInput.addEventListener('input', function () {
        var lbl = document.getElementById('sigWhiteThresholdVal');
        if (lbl) lbl.textContent = String(threshInput.value);
        refreshPreview();
      });
    }
    if (penGroup) {
      penGroup.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-pen]');
        if (!btn) return;
        penWidth = parseFloat(btn.getAttribute('data-pen')) || 2.6;
        penGroup.querySelectorAll('button[data-pen]').forEach(function (b) {
          var active = b === btn;
          b.classList.toggle('btn-neutral', active);
          b.classList.toggle('portal-btn', !active);
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      });
    }

    redrawCanvas();
  }

  function setupHiDpi() {
    if (!canvas || !ctx) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(LOGICAL_W * dpr);
    canvas.height = Math.round(LOGICAL_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getPos(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (LOGICAL_W / rect.width),
      y: (e.clientY - rect.top) * (LOGICAL_H / rect.height)
    };
  }

  function onPointerDown(e) {
    e.preventDefault();
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    uploadedImg = null;
    syncPaperCleanupVisibility();
    var fb = document.getElementById('sigFeedback');
    if (fb && fb.classList.contains('alert-info') && global.PortalApi && typeof global.PortalApi.setInlineBox === 'function') {
      global.PortalApi.setInlineBox('sigFeedback', '');
    }
    drawing = true;
    var p = getPos(e);
    currentStroke = { width: penWidth, points: [p] };
    strokes.push(currentStroke);
    redoStack = [];
    redrawCanvas();
  }

  function onPointerMove(e) {
    if (!drawing || !currentStroke) return;
    e.preventDefault();
    var p = getPos(e);
    currentStroke.points.push(p);
    redrawCanvas();
  }

  function onPointerEnd() {
    if (!drawing) return;
    drawing = false;
    currentStroke = null;
    refreshPreview();
  }

  function drawBaselineGuide(targetCtx) {
    targetCtx.save();
    targetCtx.strokeStyle = 'rgba(100, 116, 139, 0.25)';
    targetCtx.lineWidth = 1;
    targetCtx.setLineDash([4, 4]);
    targetCtx.beginPath();
    targetCtx.moveTo(20, LOGICAL_H - 34);
    targetCtx.lineTo(LOGICAL_W - 20, LOGICAL_H - 34);
    targetCtx.stroke();
    targetCtx.restore();
  }

  function drawStrokesOn(targetCtx) {
    targetCtx.save();
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.strokeStyle = '#0f172a';
    strokes.forEach(function (st) {
      if (!st.points.length) return;
      targetCtx.lineWidth = st.width;
      targetCtx.beginPath();
      targetCtx.moveTo(st.points[0].x, st.points[0].y);
      if (st.points.length === 1) {
        targetCtx.lineTo(st.points[0].x + 0.1, st.points[0].y + 0.1);
      } else {
        for (var i = 1; i < st.points.length; i++) {
          targetCtx.lineTo(st.points[i].x, st.points[i].y);
        }
      }
      targetCtx.stroke();
    });
    targetCtx.restore();
  }

  function drawUploadedOn(targetCtx) {
    if (!uploadedImg) return;
    var scale = Math.min((LOGICAL_W - 20) / uploadedImg.width, (LOGICAL_H - 20) / uploadedImg.height);
    var dw = uploadedImg.width * scale;
    var dh = uploadedImg.height * scale;
    var dx = (LOGICAL_W - dw) / 2;
    var dy = (LOGICAL_H - dh) / 2;
    targetCtx.drawImage(uploadedImg, dx, dy, dw, dh);
  }

  function redrawCanvas() {
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
    drawBaselineGuide(ctx);
    if (uploadedImg) {
      drawUploadedOn(ctx);
    } else {
      drawStrokesOn(ctx);
    }
    var undoBtn = document.getElementById('sigUndoBtn');
    if (undoBtn) undoBtn.disabled = strokes.length === 0;
    var redoBtn = document.getElementById('sigRedoBtn');
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
  }

  function undoStroke() {
    if (!strokes.length) return;
    redoStack.push(strokes.pop());
    redrawCanvas();
    refreshPreview();
  }

  function redoStroke() {
    if (!redoStack.length) return;
    strokes.push(redoStack.pop());
    redrawCanvas();
    refreshPreview();
  }

  function clearCanvas() {
    strokes = [];
    redoStack = [];
    uploadedImg = null;
    sigDataUrl = '';
    syncPaperCleanupVisibility();
    var fileInput = document.getElementById('sigFileInput');
    if (fileInput) fileInput.value = '';
    redrawCanvas();
    updatePreviewDom();
    var hadSaved = Boolean(savedServerDataUrl && /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/.test(String(savedServerDataUrl)));
    if (hadSaved && global.PortalApi && typeof global.PortalApi.setInlineBox === 'function') {
      global.PortalApi.setInlineBox('sigFeedback', 'Canvas cleared. Your previously saved signature remains on file.', 'info');
    }
  }

  function handleFileSelect(e) {
    var file = e && e.target && e.target.files ? e.target.files[0] : null;
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      PortalApi.setInlineBox('sigFeedback', 'Image file is larger than 2 MB. Please choose a smaller PNG or JPEG.', 'error');
      e.target.value = '';
      return;
    }
    PortalApi.setInlineBox('sigFeedback', '');
    var reader = new FileReader();
    reader.onerror = function () {
      PortalApi.setInlineBox('sigFeedback', 'Could not read the selected image file.', 'error');
    };
    reader.onload = function (ev) {
      var img = new Image();
      img.onerror = function () {
        PortalApi.setInlineBox('sigFeedback', 'Selected file is not a valid PNG or JPEG image.', 'error');
      };
      img.onload = function () {
        strokes = [];
        redoStack = [];
        uploadedImg = img;
        syncPaperCleanupVisibility();
        redrawCanvas();
        refreshPreview();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  function refreshPreview() {
    if (!strokes.length && !uploadedImg) {
      sigDataUrl = '';
      updatePreviewDom();
      return;
    }

    var off = document.createElement('canvas');
    off.width = Math.round(LOGICAL_W * dpr);
    off.height = Math.round(LOGICAL_H * dpr);
    var octx = off.getContext('2d');
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (uploadedImg) {
      drawUploadedOn(octx);
    } else {
      drawStrokesOn(octx);
    }

    var removeWhite = document.getElementById('sigRemoveWhite');
    var threshInput = document.getElementById('sigWhiteThreshold');
    var threshold = threshInput ? (parseInt(threshInput.value, 10) || 230) : 230;
    var imgData = octx.getImageData(0, 0, off.width, off.height);
    var data = imgData.data;

    if (removeWhite && removeWhite.checked) {
      for (var i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 0 && data[i] >= threshold && data[i + 1] >= threshold && data[i + 2] >= threshold) {
          data[i + 3] = 0;
        }
      }
      octx.putImageData(imgData, 0, 0);
    }

    // Auto-trim transparent whitespace with a clean 10px margin + ink density check
    var minX = off.width, minY = off.height, maxX = -1, maxY = -1, inkPixels = 0;
    for (var y = 0; y < off.height; y++) {
      for (var x = 0; x < off.width; x++) {
        if (data[(y * off.width + x) * 4 + 3] > 12) {
          inkPixels++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      sigDataUrl = '';
      updatePreviewDom();
      return;
    }
    if (inkPixels < 80) {
      PortalApi.setInlineBox('sigFeedback', 'Your signature looks very light or small. Try drawing a bolder stroke before saving.', 'warning');
    } else {
      var fb = document.getElementById('sigFeedback');
      if (fb && fb.classList.contains('alert-warning')) PortalApi.setInlineBox('sigFeedback', '');
    }

    var pad = Math.round(10 * dpr);
    var sx = Math.max(0, minX - pad);
    var sy = Math.max(0, minY - pad);
    var sw = Math.min(off.width - sx, (maxX - minX + 1) + pad * 2);
    var sh = Math.min(off.height - sy, (maxY - minY + 1) + pad * 2);

    var trim = document.createElement('canvas');
    trim.width = sw;
    trim.height = sh;
    trim.getContext('2d').drawImage(off, sx, sy, sw, sh, 0, 0, sw, sh);
    sigDataUrl = trim.toDataURL('image/png');
    updatePreviewDom();
  }

  function setSavedPreviewUrl(url) {
    savedServerDataUrl = String(url || '');
    updatePreviewDom();
  }

  function updatePreviewDom() {
    var saveOnlyBtn = document.getElementById('saveSigOnlyBtn');
    if (saveOnlyBtn) saveOnlyBtn.disabled = !sigDataUrl;
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('cvsu:sigchange'));
      }
    } catch (e) {}
    var img = document.getElementById('sigPreviewImg');
    var empty = document.getElementById('sigPreviewEmpty');
    if (!img || !empty) return;
    var activeSrc = sigDataUrl || savedServerDataUrl;
    var safePngUrl = /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/.test(String(activeSrc || ''));
    if (activeSrc && safePngUrl) {
      img.src = activeSrc;
      img.classList.remove('hidden');
      empty.classList.add('hidden');
    } else {
      img.removeAttribute('src');
      img.classList.add('hidden');
      var hasSaved = Boolean(PortalApi.state.studentData && PortalApi.state.studentData.student && PortalApi.state.studentData.student.hasSignature);
      empty.textContent = hasSaved
        ? 'Saved signature is on file. Draw or upload a new image only if you want to replace it.'
        : 'Draw or upload your signature to preview.';
      empty.classList.remove('hidden');
    }
  }

  function getDataUrl() {
    return sigDataUrl;
  }

  function resetAll() {
    savedServerDataUrl = '';
    clearCanvas();
    var threshInput = document.getElementById('sigWhiteThreshold');
    var threshVal = document.getElementById('sigWhiteThresholdVal');
    if (threshInput) threshInput.value = '230';
    if (threshVal) threshVal.textContent = '230';
  }

  global.PortalSignature = {
    init: init,
    clearCanvas: clearCanvas,
    undoStroke: undoStroke,
    refreshPreview: refreshPreview,
    setSavedPreviewUrl: setSavedPreviewUrl,
    updatePreviewDom: updatePreviewDom,
    getDataUrl: getDataUrl,
    resetAll: resetAll
  };
})(window);
