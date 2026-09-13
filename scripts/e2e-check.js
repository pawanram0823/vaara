// ═══════ END-TO-END LIVE SITE CHECK ═══════
// Runs against the REAL live site (getvaara.com), not local code -- this
// is the one test in this repo that catches "the code is right but the
// deploy/DNS/CDN broke something" class of bug, which none of the unit
// tests in tests/*.test.js can ever catch since those never touch a
// browser or the network.
//
// Deliberately scoped to the critical path only: does the site load, does
// the founder story render, does tapping through to the plan preview
// actually work, does onboarding have the fields it needs. Not testing
// every feature -- testing "is the front door open," the same instinct
// as a human periodically just opening the site to check it's alive.
const { chromium } = require("playwright");

const SITE_URL = process.env.VAARA_CHECK_URL || "https://getvaara.com";

async function check() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const failures = [];

  function assert(condition, message) {
    if (!condition) failures.push(message);
    else console.log(`  ✓ ${message}`);
  }

  try {
    console.log(`Checking ${SITE_URL} ...`);
    const response = await page.goto(SITE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
    assert(response && response.ok(), "Site responds with a successful status code");

    // Founder story is the actual first thing anyone should see
    const founderStoryVisible = await page.locator("#founder-story").isVisible().catch(() => false);
    assert(founderStoryVisible, "Founder story section is visible on load");

    const tryButton = page.locator('button:has-text("Try Vaara")');
    assert(await tryButton.count() > 0, "'Try Vaara' button exists");

    // Click through to the plan preview -- the actual "show value before
    // asking anything" flow built earlier. If this breaks, the whole
    // reason that fix existed is silently undone.
    if (await tryButton.count() > 0) {
      await tryButton.first().click();
      await page.waitForTimeout(500);
      const planPreviewVisible = await page.locator("#plan-preview").isVisible().catch(() => false);
      assert(planPreviewVisible, "Plan preview becomes visible after tapping 'Try Vaara'");

      const buildOwnButton = page.locator('button:has-text("Build my own week")');
      assert(await buildOwnButton.count() > 0, "'Build my own week like this' button exists in the preview");

      if (await buildOwnButton.count() > 0) {
        await buildOwnButton.first().click();
        await page.waitForTimeout(500);
        const authGateVisible = await page.locator("#auth-gate").isVisible().catch(() => false);
        assert(authGateVisible, "Sign-in/guest screen becomes visible after 'Build my own week'");
      }
    }

    // Basic asset sanity -- catches the exact kind of broken-image-path
    // mistake that happened more than once today, if it ever ships again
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
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
  }
}

check();
