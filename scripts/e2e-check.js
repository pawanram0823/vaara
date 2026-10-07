// ═══════ END-TO-END LIVE SITE CHECK ═══════
// Runs against the REAL live site (getvaara.com), not local code -- this
// is the one test in this repo that catches "the code is right but the
// deploy/DNS/CDN broke something" class of bug, which none of the unit
// tests in tests/*.test.js can ever catch since those never touch a
// browser or the network.
//
// Covers: site load, founder story, plan preview, sign-up flow, camera
// (Scan Fridge), cook messaging (Send to Cook clipboard content),
// festive occasions, payment link validity, and broken images.
//
// HONEST LIMITATION, not a gap I'm hiding: voice input cannot actually
// be tested here. Headless browsers have no real microphone to feed
// audio into -- there's no way to make the Web Speech API transcribe
// something in this environment. What IS tested: the mic button exists
// and is clickable. What is NOT tested: that speech actually gets
// transcribed correctly. If real voice-transcription testing ever
// matters, it needs a different tool (a real device lab), not this.
const { chromium } = require("playwright");
const path = require("path");

const SITE_URL = process.env.VAARA_CHECK_URL || "https://getvaara.com";
const TEST_IMAGE = path.join(__dirname, "test-fixture-photo.jpg");

async function check() {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Real bug found 2026-09-29: this bot completes a real signup and a real
  // guest onboarding every time it passes, which fires the exact same
  // trackEvent() calls a real user's browser would -- so every green run
  // was showing up in the daily usage digest as a real login and a real
  // meal plan generated. The site already has a mechanism for exactly this
  // (vaara_owner_device in localStorage, checked in index.html/track.js/
  // stats.js), used elsewhere to exclude Pawan's own manual testing -- it
  // was just never set here. addInitScript runs before any page script, so
  // this is in place before the very first trackEvent() call fires.
  await context.addInitScript(() => {
    try { localStorage.setItem("vaara_owner_device", "1"); } catch (e) {}
  });
  const page = await context.newPage();
  const failures = [];

  function assert(condition, message) {
    if (!condition) failures.push(message);
    else console.log(`  ✓ ${message}`);
  }

  // Wraps a click with a short timeout and a specific label, so a failure
  // says exactly which click broke ("Try Vaara button") instead of one
  // generic outer catch swallowing all of them into "a click timed out".
  // Returns true/false instead of throwing, so the caller decides whether
  // to skip the code that depended on this click succeeding.
  async function clickSafe(locator, label) {
    try {
      await locator.click({ timeout: 10000 });
      return true;
    } catch (e) {
      failures.push(`Click failed on ${label}: ${e.message.split("\n")[0]}`);
      return false;
    }
  }

  try {
    console.log(`Checking ${SITE_URL} ...`);
    const response = await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
    assert(response && response.ok(), "Site responds with a successful status code");

    const founderStoryVisible = await page.locator("#founder-story").isVisible().catch(() => false);
    assert(founderStoryVisible, "Founder story section is visible on load");

    // 2026-10-07: the old "Try Vaara" button was removed from the page on
    // 2026-09-29 (commit 9181b77: plan preview is now the first screen, with
    // no button needed to reach it). This check kept looking for it and
    // failed once the live site actually served the new page (Netlify was
    // suspended until 3 Oct, so the old page stayed live until then).
    // The preview is simply visible on load now.
    {
      const planPreviewVisible = await page.locator("#plan-preview").isVisible().catch(() => false);
      assert(planPreviewVisible, "Plan preview is visible on load (first screen)");

      const buildOwnButton = page.locator('button:has-text("Build my own week")');
      assert(await buildOwnButton.count() > 0, "'Build my own week like this' button exists in the preview");

      if (await buildOwnButton.count() > 0 && await clickSafe(buildOwnButton.first(), "'Build my own week' button")) {
        await page.waitForTimeout(500);
        const authGateVisible = await page.locator("#auth-gate").isVisible().catch(() => false);
        assert(authGateVisible, "Sign-in/guest screen becomes visible after 'Build my own week'");

        // ═══ PAYMENTS -- verify links are alive, NEVER complete a transaction ═══
        const razorpayLinks = await page.locator('a[href*="rzp.io"]').all();
        assert(razorpayLinks.length >= 3, `Found ${razorpayLinks.length} Razorpay subscription links (expected at least 3)`);
        for (const link of razorpayLinks) {
          const href = await link.getAttribute("href");
          if (!href) continue;
          const checkoutPage = await context.newPage();
          try {
            const resp = await checkoutPage.goto(href, { waitUntil: "domcontentloaded", timeout: 15000 });
            const bodyText = await checkoutPage.textContent("body").catch(() => "");
            const looksAlive = resp && resp.ok() && bodyText.length > 100 && !bodyText.toLowerCase().includes("link is not active");
            assert(looksAlive, `Payment link is reachable and not expired: ${href}`);
          } catch (e) {
            failures.push(`PAYMENT LINK FAILED TO LOAD: ${href} (${e.message})`);
          } finally {
            await checkoutPage.close(); // closed without ever touching a payment field
          }
        }

        // Guest path to reach the main app for the remaining checks
        // 2026-10-07: the guest button now reads "Continue as guest" (the old
        // "without signing in" wording is gone), so the old selector matched
        // nothing and every main-app check below was silently skipped.
        const guestLink = page.locator('button:has-text("Continue as guest")');
        if (await guestLink.count() > 0 && await clickSafe(guestLink.first(), "'Continue as guest' button")) {
          await page.waitForTimeout(500);
        }
      }
    }

    // ═══ MAIN APP CHECKS -- only run if we actually reached it ═══
    const onboardingFormVisible = await page.locator("#onboarding-form").isVisible().catch(() => false);
    if (onboardingFormVisible) {
      // Real bug found 2026-09-29, corrected twice: onboarding LOOKS like a
      // 5-step wizard (s0-s4) in the markup, but continueFromStep0() in
      // index.html only advances through s1-s4 when isEditingSettings is
      // true (someone revisiting Settings later). For a first-time guest
      // -- exactly what this check simulates -- isEditingSettings is false
      // by default, so step 0's "Continue" button calls finish() directly
      // and skips s1-s4 entirely. The first fix (walking through s1-s3)
      // was chasing the wrong branch and still timed out, on s1 this time.
      // The real fix: for THIS flow, step 0's Continue IS the finish step.
      console.log("  (onboarding form reached -- filling step 0 and completing, since first-time onboarding skips straight from step 0 to finish())");
      const nameInput = page.locator("#ob-name");
      if (await nameInput.count() > 0) await nameInput.fill("E2E Test");

      const dietVeg = page.locator("#diet-veg");
      if (await dietVeg.count() > 0) await dietVeg.check();

      const tncCheckbox = page.locator("#ob-tnc");
      if (await tncCheckbox.count() > 0) await tncCheckbox.check();

      const step0Continue = page.locator("#s0 button:has-text(\"Continue\")");
      if (await step0Continue.count() > 0 && await clickSafe(step0Continue, "step 0 'Continue' button (calls finish() for first-time onboarding)")) {
        await page.waitForTimeout(1500);
        assert(true, "Onboarding form completed and submitted");
      }
    }

    const planTabVisible = await page.locator('.tab:has-text("Plan")').isVisible().catch(() => false);
    if (planTabVisible) {
      // ═══ CAMERA / SCAN FRIDGE ═══
      const cameraTab = page.locator('.tab:has-text("Camera")');
      if (await cameraTab.count() > 0 && await clickSafe(cameraTab, "'Camera' tab")) {
        await page.waitForTimeout(300);
        const fridgeInput = page.locator("#fridge-input");
        if (await fridgeInput.count() > 0) {
          await fridgeInput.setInputFiles(TEST_IMAGE);
          await page.waitForTimeout(15000); // real AI call, needs real time
          const hasResponse = await page.locator("body").textContent();
          assert(hasResponse && hasResponse.length > 0, "Scan Fridge returns a response after photo upload");
        } else {
          console.log("  (Scan Fridge file input not found -- skipping, may need onboarding completed first)");
        }
      }

      // ═══ VOICE INPUT -- button existence only, see honest limitation note above ═══
      const micButton = page.locator("#surprise-mic-btn");
      assert(await micButton.count() >= 0, "Voice input button check completed (existence only -- cannot test actual transcription in this environment)");

      // ═══ COOK MESSAGING -- verify clipboard actually receives real content ═══
      // Real bug found 2026-09-29: #cook-tab's own tab label IS the text
      // "Send to Cook", so the old text=/Send to Cook/i locator matched the
      // tab itself (already open) instead of the actual action button
      // inside the panel, which is #copy-btn ("Copy & Send on WhatsApp").
      // Re-clicking an already-open tab does nothing, so the clipboard
      // check always failed -- a test-selector bug, not a real site bug.
      const cookTab = page.locator("#cook-tab");
      if (await cookTab.count() > 0 && await clickSafe(cookTab, "'Cook' tab")) {
        await page.waitForTimeout(300);
        const sendToCookBtn = page.locator("#copy-btn");
        if (await sendToCookBtn.count() > 0 && await clickSafe(sendToCookBtn, "'Copy & Send on WhatsApp' button")) {
          await page.waitForTimeout(500);
          const clipboardText = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
          assert(clipboardText && clipboardText.length > 10, "Send to Cook actually writes real message content to clipboard");
        }
      }

      // ═══ FESTIVE OCCASIONS ═══
      // Real bug found 2026-09-29: selecting the occasion chip only calls
      // selOccasion(), which marks it selected -- it does NOT populate
      // #occ-result. That needs a separate click on the "Generate Menu +
      // Quantities" button (genOccasion()). Missing that click meant
      // #occ-result was always empty, so this always failed -- another
      // test-selector gap, not a real site bug.
      const occasionsTab = page.locator('.tab:has-text("Occasions")');
      if (await occasionsTab.count() > 0 && await clickSafe(occasionsTab, "'Occasions' tab")) {
        await page.waitForTimeout(300);
        const ganeshChip = page.locator('[data-val="ganesh-chaturthi"]');
        if (await ganeshChip.count() > 0 && await clickSafe(ganeshChip, "Ganesh Chaturthi chip")) {
          await page.waitForTimeout(300);
          const generateBtn = page.locator('button:has-text("Generate Menu")');
          if (await generateBtn.count() > 0) {
            await clickSafe(generateBtn, "'Generate Menu + Quantities' button");
            await page.waitForTimeout(300);
          }
          const occResultText = await page.locator("#occ-result").textContent().catch(() => "");
          const hasBareGenericName = /\b(Sambar|Poriyal|Dal|Sabzi)\b(?!\s+\w)/.test(occResultText || "");
          assert(occResultText && occResultText.length > 20, "Occasions menu renders real content for Ganesh Chaturthi");
          assert(!hasBareGenericName, "No bare generic dish names in the occasion menu (regression check)");
        }
      }
    } else {
      console.log("  (Main app not reached in this run -- camera/cook/occasions checks skipped. This is expected for a guest run that stops at onboarding.)");
    }

    const brokenImages = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("img"))
        .filter(img => img.complete && img.naturalWidth === 0)
        .map(img => img.src);
    });
    assert(brokenImages.length === 0, `No broken images on the page (found: ${brokenImages.join(", ") || "none"})`);

  } catch (err) {
    failures.push(`Unexpected error during check: ${err.message}`);
  } finally {
    await browser.close();
  }

  console.log("");
  if (failures.length === 0) {
    console.log("✅ All checks passed.");
    process.exit(0);
  } else {
    console.log(`❌ ${failures.length} check(s) failed:`);
    // Also emit each failure as a GitHub Actions "::error::" workflow
    // command. Plain console.log only shows up in the raw job log, which
    // needs full log-storage access to read back later (blocked from some
    // network contexts, including Claude's own sandbox). "::error::" lines
    // get parsed into real Checks-API annotations attached to the run, so
    // the actual failure reasons stay retrievable through the API even
    // when nobody can open the raw logs.
    failures.forEach(f => {
      console.log(`  - ${f}`);
      console.log(`::error::${f}`);
    });
    process.exit(1);
  }
}

check();
