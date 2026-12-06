'use strict';

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function resampleFloat(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    output[i] = sum / Math.max(1, end - start);
  }
  return output;
}

function pcm16Base64(floatSamples) {
  const pcm = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const sample = Math.max(-1, Math.min(1, floatSamples[i]));
    pcm[i] = sample < 0 ? sample * 32768 : sample * 32767;
  }
  return bytesToBase64(new Uint8Array(pcm.buffer));
}

function base64PcmToFloat(base64) {
  const raw = atob(base64);
  const pcm = new Int16Array(raw.length / 2);
  for (let i = 0; i < pcm.length; i++) {
    pcm[i] = ((raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8)) << 16) >> 16;
  }
  const samples = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
  return samples;
}

function normalizeSpeech(text) {
  return String(text || '').trim().toLowerCase();
}

function isNegativeSpeech(text) {
  const normalized = normalizeSpeech(text);
  if (!normalized) return false;
  return /\b(no|nope|cancel|stop|don'?t|do not|never mind|beda|illa|nahi|mat)\b/i.test(normalized) ||
    /(ಬೇಡ|ಇಲ್ಲ|नहीं|मत)/.test(normalized);
}

function hasSpokenAffirmative(text) {
  const normalized = normalizeSpeech(text);
  if (!normalized || isNegativeSpeech(normalized)) return false;
  return /\b(yes|yeah|yep|yup|sure|ok|okay|confirm|submit|go ahead|please|correct|right|haan|ha|houdu|howdu|sari|seri|maadi|karo|bhejo)\b/i.test(normalized) ||
    /(ಹೌದು|ಸರಿ|ಮಾಡಿ|हाँ|हां|ठीक|सही)/.test(normalized);
}

function formatDistance(distanceMeters) {
  if (!Number.isFinite(distanceMeters)) return '';
  return distanceMeters < 1000
    ? `${Math.round(distanceMeters)} m away`
    : `${(distanceMeters / 1000).toFixed(1)} km away`;
}

export function initResidentAi({ $, api, L, maplibreGL, show, message, getProfile, onReportSubmitted }) {
  let socket = null;
  let audioContext = null;
  let mediaStream = null;
  let mediaSource = null;
  let audioProcessor = null;
  let openTimer = null;
  let setupTimer = null;
  let playbackSources = [];
  let nextPlayAt = 0;
  let intentionalClose = false;
  let setupComplete = false;
  let failureReason = '';
  let latestSpeech = '';
  let lastSpeechAt = 0;
  let firstAudioPending = false;
  let pendingConfirmation = null;
  let activeTranscriptRole = null;
  let activeTranscriptTextEl = null;
  let vehicleMap = null;
  let vehicleResidentMarker = null;
  let vehicleRiderMarker = null;

  const setState = (state, pill, text) => {
    $('aiOrb').dataset.state = state;
    $('aiStatusPill').textContent = pill;
    $('aiStatusText').textContent = text;
  };

  const setError = (text = '') => {
    const box = $('aiError');
    box.textContent = text;
    box.hidden = !text;
  };

  const clearTimers = () => {
    clearTimeout(openTimer);
    clearTimeout(setupTimer);
    openTimer = null;
    setupTimer = null;
  };

  const appendTranscript = (role, speaker, text, mergeIfSameRole = true) => {
    const clean = String(text || '');
    if (!clean.trim() && !mergeIfSameRole) return;
    const container = $('aiTranscript');
    const empty = container.querySelector('.ai-transcript-empty');
    if (empty) empty.remove();

    if (mergeIfSameRole && activeTranscriptRole === role && activeTranscriptTextEl) {
      activeTranscriptTextEl.textContent += clean;
      container.scrollTop = container.scrollHeight;
      return;
    }

    const row = document.createElement('div');
    row.className = `ai-turn is-${role}`;
    const label = document.createElement('span');
    label.className = 'ai-turn-speaker';
    label.textContent = speaker;
    const body = document.createElement('div');
    body.className = 'ai-turn-text';
    body.textContent = clean.trimStart();
    row.append(label, body);
    container.append(row);
    container.scrollTop = container.scrollHeight;

    if (mergeIfSameRole) {
      activeTranscriptRole = role;
      activeTranscriptTextEl = body;
    } else {
      activeTranscriptRole = null;
      activeTranscriptTextEl = null;
    }
  };

  const stopPlayback = () => {
    for (const source of playbackSources) {
      try { source.stop(); } catch {}
    }
    playbackSources = [];
    if (audioContext) nextPlayAt = audioContext.currentTime;
  };

  const queueAudio = (base64, mimeType) => {
    if (!audioContext) return;
    const match = String(mimeType || '').match(/rate=(\d+)/i);
    const rate = Number(match?.[1]) || 24000;
    const samples = base64PcmToFloat(base64);
    if (!samples.length) return;
    const buffer = audioContext.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    const start = Math.max(audioContext.currentTime + 0.03, nextPlayAt);
    source.start(start);
    nextPlayAt = start + buffer.duration;
    playbackSources.push(source);
    if (socket?.readyState === WebSocket.OPEN && setupComplete) {
      setState('speaking', 'Speaking', 'TrashBuddy is replying. Speak anytime to interrupt.');
    }
    if (firstAudioPending) {
      firstAudioPending = false;
      if (lastSpeechAt) {
        const latency = $('aiLatency');
        latency.textContent = `First-audio latency: ~${Math.max(0, Date.now() - lastSpeechAt)} ms`;
        latency.hidden = false;
      }
    }
    source.onended = () => {
      playbackSources = playbackSources.filter(item => item !== source);
      if (!playbackSources.length && socket?.readyState === WebSocket.OPEN && setupComplete) {
        setState('listening', 'Listening', 'Speak naturally in English, Kannada, or Hindi.');
      }
    };
  };

  const setConfirmation = (confirmation) => {
    pendingConfirmation = confirmation || null;
    const card = $('aiConfirmCard');
    if (!pendingConfirmation) {
      card.hidden = true;
      $('aiConfirmSummary').textContent = '';
      return;
    }
    $('aiConfirmSummary').textContent = pendingConfirmation.summary || 'Missed collection report';
    $('aiConfirmYes').disabled = false;
    $('aiConfirmNo').disabled = false;
    card.hidden = false;
  };

  const renderEtaCard = (eta) => {
    const box = $('aiEtaBox');
    if (!eta || typeof eta !== 'object') {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    $('aiEtaEstimate').textContent = !eta.assigned
      ? 'No assigned vehicle'
      : (eta.fresh && Number.isFinite(eta.estimatedMinutes))
        ? `~${eta.estimatedMinutes} min away`
        : 'Waiting for live movement';
    const windowPill = $('aiEtaWindow');
    windowPill.className = 'status-pill';
    if (eta.historicalWindow?.label) {
      windowPill.classList.add('is-fresh');
      windowPill.textContent = `Usual: ${eta.historicalWindow.label}`;
    } else {
      windowPill.classList.add('is-stale');
      windowPill.textContent = 'No history yet';
    }
    $('aiEtaSummary').textContent = eta.summary || '';
  };

  const compressImageFile = async (file) => {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Could not read the selected image.'));
      reader.readAsDataURL(file);
    });
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unsupported image format.'));
      image.src = String(dataUrl);
    });
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return {
      previewUrl: jpegDataUrl,
      imageBase64: jpegDataUrl.split(',')[1] || '',
      mimeType: 'image/jpeg',
    };
  };

  const renderVehicleCard = (data) => {
    const card = $('aiVehicleCard');
    if (!data || typeof data !== 'object') {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const freshPill = $('aiVehicleFresh');
    freshPill.className = 'status-pill';

    if (!data.assigned) {
      $('aiVehicleNumber').textContent = 'No assigned vehicle yet';
      freshPill.classList.add('is-stale');
      freshPill.textContent = 'Unassigned';
      $('aiVehicleMeta').textContent = 'Your collection point is saved, and no rider vehicle is assigned to it yet.';
    } else {
      const label = data.vehicle?.vehicleNumber || data.vehicle?.riderName || 'Assigned BBMP vehicle';
      $('aiVehicleNumber').textContent = label;
      freshPill.classList.add(data.fresh ? 'is-fresh' : 'is-stale');
      freshPill.textContent = data.fresh ? 'Live now' : (data.location ? 'Last seen' : 'Offline');

      const parts = [];
      const dist = formatDistance(data.distanceMeters);
      if (dist) parts.push(dist);
      if (data.lastUpdatedAt) {
        const when = new Date(data.lastUpdatedAt);
        if (!Number.isNaN(when.getTime())) parts.push(`Updated ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
      }
      if (!data.location) parts.push('No GPS broadcast received yet');
      $('aiVehicleMeta').textContent = parts.join(' · ') || 'Checking assigned vehicle location.';
    }

    const resLat = Number(data.resident?.latitude);
    const resLng = Number(data.resident?.longitude);
    const hasResident = Number.isFinite(resLat) && Number.isFinite(resLng);
    const ridLat = Number(data.location?.latitude);
    const ridLng = Number(data.location?.longitude);
    const hasRider = Number.isFinite(ridLat) && Number.isFinite(ridLng);

    const mapEl = $('aiVehicleMap');
    if (!hasResident && !hasRider) {
      mapEl.hidden = true;
      return;
    }
    mapEl.hidden = false;

    requestAnimationFrame(() => {
      if (!vehicleMap) {
        vehicleMap = L.map(mapEl, { zoomSnap: 0.5 }).setView(
          hasResident ? [resLat, resLng] : [ridLat, ridLng],
          14.5,
        );
        try {
          maplibreGL({ style: 'https://tiles.openfreemap.org/styles/positron' }).addTo(vehicleMap);
        } catch {
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(vehicleMap);
        }
        vehicleMap.attributionControl.setPrefix(false);
      }
      vehicleMap.invalidateSize();

      if (hasResident) {
        if (vehicleResidentMarker) {
          vehicleResidentMarker.setLatLng([resLat, resLng]);
        } else {
          vehicleResidentMarker = L.marker([resLat, resLng], {
            icon: L.divIcon({ className: '', html: '<span class="resident-home-pin" title="Your home"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
          }).addTo(vehicleMap);
        }
        vehicleResidentMarker.bindPopup('Your collection point');
      } else if (vehicleResidentMarker) {
        vehicleResidentMarker.remove();
        vehicleResidentMarker = null;
      }

      if (hasRider) {
        if (vehicleRiderMarker) {
          vehicleRiderMarker.setLatLng([ridLat, ridLng]);
        } else {
          vehicleRiderMarker = L.marker([ridLat, ridLng], {
            icon: L.divIcon({ className: '', html: '<span class="live-truck-marker" aria-hidden="true"><img src="/resident/images/auto.webp" alt=""></span>', iconSize: [48, 48], iconAnchor: [24, 24] }),
          }).addTo(vehicleMap);
        }
        vehicleRiderMarker.bindPopup(data.vehicle?.vehicleNumber || 'Assigned BBMP vehicle');
      } else if (vehicleRiderMarker) {
        vehicleRiderMarker.remove();
        vehicleRiderMarker = null;
      }

      if (hasResident && hasRider) {
        vehicleMap.fitBounds(L.latLngBounds([[resLat, resLng], [ridLat, ridLng]]), { padding: [36, 36], maxZoom: 16 });
      } else if (hasResident) {
        vehicleMap.setView([resLat, resLng], 15);
      } else if (hasRider) {
        vehicleMap.setView([ridLat, ridLng], 15);
      }
    });
  };

  const confirmReport = async (confirmationId, viaVoice = false) => {
    const id = confirmationId || pendingConfirmation?.id;
    if (!id) throw new Error('No pending report confirmation to submit.');
    if (viaVoice && !hasSpokenAffirmative(latestSpeech)) {
      throw new Error('Wait for the resident to clearly say yes before confirming the report.');
    }
    $('aiConfirmYes').disabled = true;
    $('aiConfirmNo').disabled = true;
    const response = await api(`/api/ai/resident/confirm/${encodeURIComponent(id)}`, {});
    setConfirmation(null);
    appendTranscript('tool', 'Submitted', 'Issue report submitted to TrashBuddy tracker.', false);
    message('Report submitted.');
    if (onReportSubmitted) await onReportSubmitted(response.data);
    return { saved: true, request: response.data || {} };
  };

  const cancelReport = async (confirmationId) => {
    const id = confirmationId || pendingConfirmation?.id;
    if (!id) {
      setConfirmation(null);
      return { cancelled: false };
    }
    $('aiConfirmYes').disabled = true;
    $('aiConfirmNo').disabled = true;
    const response = await api(`/api/ai/confirm/${encodeURIComponent(id)}`, undefined, 'DELETE');
    setConfirmation(null);
    appendTranscript('tool', 'Cancelled', 'Cancelled draft report. Nothing was submitted.', false);
    message('Draft report cancelled.');
    return { cancelled: Boolean(response.cancelled) };
  };

  const handleToolCalls = async (calls) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const responses = [];
    for (const call of calls) {
      const name = call.name || 'unknown';
      const args = call.args && typeof call.args === 'object' ? call.args : {};
      let result = null;
      try {
        if (name === 'getVehicleStatus' || name === 'getPredictedArrival' || name === 'prepareMissedCollectionReport' || name === 'prepareServiceRequestReport') {
          const apiRes = await api(`/api/ai/resident/tools/${encodeURIComponent(name)}`, { arguments: args });
          result = apiRes.data || {};
          if (name === 'getVehicleStatus') {
            renderVehicleCard(result);
            const summary = result.assigned
              ? `Checked assigned vehicle ${result.vehicle?.vehicleNumber || ''}${result.distanceMeters != null ? ` (${formatDistance(result.distanceMeters)})` : ''}.`
              : 'No vehicle is currently assigned to your collection point.';
            appendTranscript('tool', 'Vehicle status', summary.trim(), false);
          } else if (name === 'getPredictedArrival') {
            renderEtaCard(result);
            appendTranscript('tool', 'Arrival ETA', result.summary || 'Checked predicted arrival window.', false);
          } else if (name === 'prepareMissedCollectionReport' || name === 'prepareServiceRequestReport') {
            latestSpeech = '';
            if (result.confirmation) setConfirmation(result.confirmation);
            appendTranscript('tool', 'Draft report', result.confirmation?.summary || 'Prepared issue report for confirmation.', false);
          }
        } else if (name === 'requestPhotoCapture') {
          const source = String(args.source || 'any').toLowerCase();
          const input = $('aiPhotoInput');
          if (source === 'camera') input.setAttribute('capture', 'environment');
          else input.removeAttribute('capture');
          $('aiPhotoBtn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          appendTranscript('tool', 'Photo / ticket', args.reason || 'Choose Open camera, Choose from gallery, or type the issue below.', false);
          try { input.click(); } catch {}
          result = { opened: true, source };
        } else if (name === 'confirmPreparedAction') {
          result = await confirmReport(args.confirmationId, true);
        } else if (name === 'cancelPreparedAction') {
          result = await cancelReport(args.confirmationId);
        } else {
          result = { error: 'Tool is not supported in this client.' };
        }
      } catch (error) {
        result = { error: error.message || 'Tool failed.' };
        if (name === 'confirmPreparedAction') {
          if (pendingConfirmation) {
            $('aiConfirmYes').disabled = false;
            $('aiConfirmNo').disabled = false;
          }
        }
      }
      const safeResponse = result && typeof result === 'object' && !Array.isArray(result) ? result : { data: result };
      responses.push({ id: call.id, name, response: safeResponse });
    }
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
    }
    latestSpeech = '';
  };

  const stop = async (preserveStatus = false) => {
    const activeSocket = socket;
    socket = null;
    intentionalClose = true;
    clearTimers();
    if (audioProcessor) {
      audioProcessor.onaudioprocess = null;
      try { audioProcessor.disconnect(); } catch {}
      audioProcessor = null;
    }
    if (mediaSource) {
      try { mediaSource.disconnect(); } catch {}
      mediaSource = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach(track => track.stop());
      mediaStream = null;
    }
    stopPlayback();
    if (activeSocket && activeSocket.readyState < 2) {
      try { activeSocket.close(1000, 'Resident ended voice session'); } catch {}
    }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = null;
      try { await ctx.close(); } catch {}
    }
    const toggle = $('aiToggleBtn');
    toggle.disabled = false;
    toggle.textContent = 'Start voice assistant';
    toggle.classList.remove('is-active');
    if (!preserveStatus) {
      setState('idle', 'Ready', 'Tap Start voice assistant to check your assigned BBMP vehicle or report a missed collection.');
    }
  };

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.WebSocket) {
      setError('This browser does not support live microphone voice sessions.');
      setState('error', 'Unsupported', 'Use a modern browser with microphone support.');
      return;
    }

    const toggle = $('aiToggleBtn');
    failureReason = '';
    setupComplete = false;
    intentionalClose = false;
    latestSpeech = '';
    lastSpeechAt = 0;
    firstAudioPending = false;
    activeTranscriptRole = null;
    activeTranscriptTextEl = null;
    setError('');
    $('aiLatency').hidden = true;
    $('aiTranscript').replaceChildren();
    toggle.disabled = true;
    setState('connecting', 'Microphone', 'Waiting for microphone permission…');

    try {
      let micTimedOut = false;
      let micTimer;
      const micReq = navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      micReq.then(stream => { if (micTimedOut) stream.getTracks().forEach(track => track.stop()); }).catch(() => {});
      const micTimeout = new Promise((_, reject) => {
        micTimer = setTimeout(() => {
          micTimedOut = true;
          reject(new Error('Microphone permission timed out. Allow microphone access and retry.'));
        }, 45000);
      });
      try { mediaStream = await Promise.race([micReq, micTimeout]); } finally { clearTimeout(micTimer); }

      audioContext = new AudioContext({ sampleRate: 16000 });
      await audioContext.resume();

      setState('connecting', 'Connecting', 'Starting secure Gemini Live session…');
      const sessionData = await api('/api/ai/session/resident', {});
      if (!sessionData?.token || !sessionData?.setup) {
        throw new Error('Voice assistant is temporarily unavailable.');
      }

      const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(sessionData.token)}`;
      socket = new WebSocket(wsUrl);
      nextPlayAt = 0;

      openTimer = setTimeout(() => {
        failureReason = 'Could not reach the Gemini Live service in time. Please check your internet connection.';
        setError(failureReason);
        setState('error', 'Timed out', failureReason);
        stop(true);
      }, 15000);

      socket.onopen = () => {
        clearTimeout(openTimer);
        openTimer = null;
        setState('connecting', 'Configuring', 'Connecting TrashBuddy assistant…');
        socket.send(JSON.stringify({ setup: sessionData.setup }));
        setupTimer = setTimeout(() => {
          failureReason = 'Voice assistant setup timed out. Please try again.';
          setError(failureReason);
          setState('error', 'Setup timeout', failureReason);
          stop(true);
        }, 20000);
      };

      socket.onmessage = async (event) => {
        let raw = event.data;
        try {
          if (raw instanceof Blob) raw = new TextDecoder('utf-8', { fatal: false }).decode(await raw.arrayBuffer());
          else if (raw instanceof ArrayBuffer) raw = new TextDecoder('utf-8', { fatal: false }).decode(raw);
          const payload = JSON.parse(raw);
          if (payload.error) {
            failureReason = payload.error.message || payload.error.status || 'Gemini Live rejected the session.';
            setError(failureReason);
            setState('error', 'Session error', failureReason);
            stop(true);
            return;
          }
          if (payload.setupComplete) {
            setupComplete = true;
            clearTimeout(setupTimer);
            setupTimer = null;
            toggle.disabled = false;
            toggle.textContent = 'Stop voice assistant';
            toggle.classList.add('is-active');
            setState('listening', 'Listening', 'Speak naturally in English, Kannada, or Hindi.');

            const source = audioContext.createMediaStreamSource(mediaStream);
            const processor = audioContext.createScriptProcessor(4096, 1, 1);
            mediaSource = source;
            audioProcessor = processor;
            processor.onaudioprocess = (audioEvent) => {
              if (socket?.readyState !== WebSocket.OPEN) return;
              const samples = resampleFloat(audioEvent.inputBuffer.getChannelData(0), audioContext.sampleRate, 16000);
              if (!samples.length) return;
              audioEvent.outputBuffer.getChannelData(0).fill(0);
              socket.send(JSON.stringify({ realtimeInput: { audio: { data: pcm16Base64(samples), mimeType: 'audio/pcm;rate=16000' } } }));
            };
            source.connect(processor);
            processor.connect(audioContext.destination);
          }

          const content = payload.serverContent;
          if (content?.inputTranscription?.text) {
            const text = content.inputTranscription.text;
            latestSpeech += text;
            lastSpeechAt = Date.now();
            firstAudioPending = true;
            appendTranscript('user', 'You', text, true);
          }
          if (content?.outputTranscription?.text) {
            appendTranscript('assistant', 'TrashBuddy', content.outputTranscription.text, true);
          }
          if (content?.modelTurn?.parts) {
            for (const part of content.modelTurn.parts) {
              if (part.inlineData?.data) queueAudio(part.inlineData.data, part.inlineData.mimeType);
            }
          }
          if (content?.interrupted) {
            stopPlayback();
            if (socket?.readyState === WebSocket.OPEN && setupComplete) {
              setState('listening', 'Listening', 'Listening…');
            }
          }
          if (payload.toolCall?.functionCalls?.length) {
            const calls = payload.toolCall.functionCalls.map(call => ({ id: call.id, name: call.name, args: call.args || {} }));
            await handleToolCalls(calls);
          }
          if (payload.goAway) {
            setState('connecting', 'Ending soon', 'Voice session limit reached; tap Stop and Start for a fresh session.');
          }
        } catch (error) {
          if (error instanceof SyntaxError) return;
          failureReason = error.message || 'Could not process voice assistant response.';
          setError(failureReason);
          setState('error', 'Error', failureReason);
          stop(true);
        }
      };

      socket.onerror = () => {
        failureReason = 'Could not connect to Gemini Live. Please check your network and try again.';
        setError(failureReason);
        setState('error', 'Connection error', failureReason);
      };

      socket.onclose = (event) => {
        if (intentionalClose) return;
        const reason = failureReason || (setupComplete
          ? 'Voice session ended.'
          : `Could not start voice session (code ${event.code}).`);
        if (failureReason || !setupComplete) setError(reason);
        setState(failureReason || !setupComplete ? 'error' : 'idle', failureReason || !setupComplete ? 'Disconnected' : 'Ended', reason);
        stop(true).catch(() => {});
      };
    } catch (error) {
      failureReason = error.name === 'NotAllowedError'
        ? 'Microphone access was denied. Enable microphone permission for this site and retry.'
        : error.message;
      setError(failureReason);
      setState('error', 'Could not start', failureReason);
      await stop(true);
    }
  };

  $('aiToggleBtn').onclick = () => {
    if (socket || audioContext || mediaStream) {
      stop(false);
    } else {
      start();
    }
  };

  $('aiConfirmYes').onclick = async () => {
    try {
      setError('');
      await confirmReport(pendingConfirmation?.id, false);
    } catch (error) {
      $('aiConfirmYes').disabled = false;
      $('aiConfirmNo').disabled = false;
      setError(error.message || 'Could not submit report. Please retry.');
    }
  };

  $('aiConfirmNo').onclick = async () => {
    try {
      setError('');
      await cancelReport(pendingConfirmation?.id);
    } catch (error) {
      $('aiConfirmYes').disabled = false;
      $('aiConfirmNo').disabled = false;
      setError(error.message || 'Could not cancel draft report.');
    }
  };

  $('aiOpenLiveBtn').onclick = () => show('live');

  $('aiCheckEtaBtn').onclick = async () => {
    const btn = $('aiCheckEtaBtn');
    btn.disabled = true;
    setError('');
    try {
      const res = await api('/api/ai/resident/eta', undefined, 'GET');
      renderEtaCard(res.data || {});
    } catch (error) {
      setError(error.message || 'Could not calculate predicted arrival right now.');
    } finally {
      btn.disabled = false;
    }
  };

  $('aiPhotoCameraBtn')?.addEventListener('click', () => {
    const input = $('aiPhotoInput');
    input.setAttribute('capture', 'environment');
    input.click();
  });
  $('aiPhotoBtn').onclick = () => {
    const input = $('aiPhotoInput');
    input.removeAttribute('capture');
    input.click();
  };

  $('aiTypedIssueForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const descEl = $('aiIssueDescription');
    const description = descEl.value.trim();
    if (description.length < 3) {
      setError('Describe the issue in at least 3 characters.');
      return;
    }
    const submitBtn = $('aiTypedSubmitBtn');
    submitBtn.disabled = true;
    setError('');
    try {
      const profile = getProfile ? getProfile() : null;
      const res = await api('/api/ai/resident/requests', {
        category: $('aiIssueCategory').value,
        description,
        streetName: profile?.street || '',
        locality: profile?.locality || '',
        latitude: profile?.latitude,
        longitude: profile?.longitude,
      });
      descEl.value = '';
      appendTranscript('tool', 'Ticket created', `${$('aiIssueCategory').selectedOptions[0]?.text || 'Issue'}: ${description}`, false);
      message('Ticket created and saved to My reports.');
      if (onReportSubmitted) await onReportSubmitted(res.data);
    } catch (error) {
      setError(error.message || 'Could not create ticket. Please try again.');
    } finally {
      submitBtn.disabled = false;
    }
  });
  $('aiPhotoInput').onchange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const btn = $('aiPhotoBtn');
    btn.disabled = true;
    setError('');
    $('aiDuplicateNotice').hidden = true;
    $('aiSeverityPill').hidden = true;
    try {
      const compressed = await compressImageFile(file);
      $('aiPhotoPreview').src = compressed.previewUrl;
      $('aiPhotoStatus').textContent = 'Analyzing photo with Gemini AI and uploading…';
      $('aiPhotoPreviewWrap').hidden = false;

      const profile = getProfile ? getProfile() : null;
      const res = await api('/api/ai/resident/triage-photo', {
        imageBase64: compressed.imageBase64,
        mimeType: compressed.mimeType,
        notes: $('aiPhotoNotes').value.trim(),
        streetName: profile?.street || '',
        locality: profile?.locality || '',
        latitude: profile?.latitude,
        longitude: profile?.longitude,
      });
      const data = res.data || {};
      const severity = String(data.triage?.severity || 'medium').toLowerCase();
      const sevPill = $('aiSeverityPill');
      sevPill.className = `severity-pill is-${severity}`;
      sevPill.textContent = `Severity: ${severity}`;
      sevPill.hidden = false;
      $('aiPhotoStatus').textContent = `Photo saved (${data.triage?.category || 'Issue'}). Review the confirmation card below to submit.`;

      if (Array.isArray(data.duplicates) && data.duplicates.length) {
        const nearest = data.duplicates[0];
        const notice = $('aiDuplicateNotice');
        notice.textContent = `Nearby open report found ${nearest.distanceMeters} m away (${nearest.streetName || 'nearby'}). Submitting will link this photo to help crews prioritize.`;
        notice.hidden = false;
      }
      if (data.confirmation) setConfirmation(data.confirmation);
    } catch (error) {
      setError(error.message || 'Could not triage photo. Please try again.');
      $('aiPhotoStatus').textContent = 'Photo triage failed.';
    } finally {
      btn.disabled = false;
    }
  };

  return {
    stop,
    refreshMapSize: () => {
      if (vehicleMap && !$('aiVehicleMap').hidden) vehicleMap.invalidateSize();
    },
  };
}
