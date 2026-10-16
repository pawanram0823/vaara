// Vaara — ob-photo.js
// ═══════ ONBOARDING PHOTO ═══════
// FIX: phone camera photos can be several MB, and Netlify Functions reject
// requests above ~6MB. Previously this sent the raw file with no resizing,
// so a big, perfectly clear photo could silently fail in ways indistinguishable
// from a genuinely bad photo. Downscale to a max 1600px edge and re-encode as
// JPEG before sending -- plenty of resolution for text/handwriting recognition
// at a fraction of the size.
function compressImageForUpload(file, maxDim = 1600, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => { img.src = reader.result; };
    reader.onerror = reject;
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round(height * (maxDim / width)); width = maxDim; }
        else { width = Math.round(width * (maxDim / height)); height = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(dataUrl.split(',')[1]);
    };
    img.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleObPhoto(input) {
  const file = input.files[0];
  if (!file) return;

  const status = document.getElementById('ob-photo-status');
  status.style.display = 'block';
  status.textContent = 'Reading your photo...';

  // Higher-fidelity than the default compressImageForUpload() call elsewhere —
  // this path specifically reads dense handwritten tables (dates, small
  // cursive, multiple columns). The default 1600px/0.85 compression can blur
  // small handwriting past legibility even when a human reads it fine at
  // full size. Accuracy matters more than upload speed for a one-time
  // onboarding import, so this path gets a higher-fidelity pass.
  //
  // CRITICAL FIX: this call used to sit OUTSIDE the try/catch below — a
  // failed image decode (e.g. iPhone HEIC photos) failed completely
  // silently: no error, no network request, nothing in any log. This is
  // very likely why the legible weekly-plan photo appeared to just do
  // nothing — the request may never have reached vision.js at all.
  let base64;
  try {
    base64 = await compressImageForUpload(file, 2200, 0.92);
  } catch (e) {
    status.textContent = "Couldn't read that photo — try a JPG/PNG, or take the photo again instead of choosing an existing one.";
    return;
  }

  try {
    const response = await fetch('/.netlify/functions/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageData: base64,
        mediaType: file.type || 'image/jpeg',
        mode: 'dishes'
      })
    });

    if (!response.ok) {
      // SAFETY/HONESTY FIX: this used to collapse every server error into
      // "Could not read photo," identical to the message shown when the AI
      // genuinely saw nothing — so a missing API key and a blurry photo were
      // indistinguishable to the user. Surface the real backend error instead.
      let detail = '';
      try { const errBody = await response.json(); detail = errBody.error || ''; } catch(e) {}
      throw new Error(detail || ('Server error ' + response.status));
    }
    const data = await response.json();

    if (data.breakfast && data.breakfast.length) {
      const bf = document.getElementById('ob-bf');
      bf.value = (bf.value ? bf.value + ', ' : '') + data.breakfast.join(', ');
    }
    if (data.lunch && data.lunch.length) {
      const lu = document.getElementById('ob-lu');
      lu.value = (lu.value ? lu.value + ', ' : '') + data.lunch.join(', ');
    }
    if (data.dinner && data.dinner.length) {
      const di = document.getElementById('ob-di');
      di.value = (di.value ? di.value + ', ' : '') + data.dinner.join(', ');
    }
    // STRUCTURAL FIX: this used to be pass/fail — if the AI couldn't confidently
    // sort every dish into breakfast/lunch/dinner, the whole photo was treated
    // as "nothing found," even when it read real dish names off a real messy
    // handwritten plan. Real handwriting rarely sorts cleanly. Dishes the AI
    // could read but couldn't confidently classify now land in "uncertain" and
    // still get shown to the person — dropped into Lunch as a starting point,
    // since that's editable in two seconds, versus a legible dish getting
    // silently discarded because a hand-drawn table line was ambiguous.
    if (data.uncertain && data.uncertain.length) {
      const lu = document.getElementById('ob-lu');
      lu.value = (lu.value ? lu.value + ', ' : '') + data.uncertain.join(', ');
    }

    const total = (data.breakfast||[]).length + (data.lunch||[]).length + (data.dinner||[]).length + (data.uncertain||[]).length;
    if (total > 0) {
      const uncertainNote = (data.uncertain && data.uncertain.length)
        ? ` (${data.uncertain.length} weren't clearly one meal — added to Lunch, move them if needed)`
        : '';
      status.textContent = `✓ Found ${total} dishes.${uncertainNote} Check and edit below, then continue.`;
      status.style.color = 'var(--green)';
    } else if (data.raw) {
      // AI responded, but its output didn't parse as JSON — a real bug, not a blurry photo.
      status.textContent = "Got a response but couldn't parse it properly — that's a bug on our end. Try again, or type your dishes below.";
      status.style.color = 'var(--accent)';
      console.error("vision.js returned unparsed output:", data.raw);
    } else {
      // FIX: this used to say "Could not find dishes clearly," blaming photo
      // quality even when the AI read the photo fine but found nothing shaped
      // like a day/meal dish list (e.g. a recipe photo, a fridge shot, or food
      // itself rather than a written plan). Say what's actually true instead.
      status.textContent = "Couldn't find a breakfast/lunch/dinner list in this photo. If it wasn't a written meal plan, just type your dishes below instead.";
      status.style.color = 'var(--accent)';
    }

  } catch(err) {
    status.textContent = 'Photo scan failed: ' + err.message + '. Please type your dishes below.';
    status.style.color = 'var(--accent)';
  }
  input.value = '';
}

// ═══════ QUICK FILL ═══════
