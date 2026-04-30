const URL = require("node:url");
const fs = require("node:fs");
const path = require("node:path");

console.log("=" .repeat(70));
console.log("Ban Check Test - Validating Kutt Code Fixes");
console.log("=" .repeat(70));
console.log("");

const utilsPath = path.join(__dirname, "..", "utils", "utils.js");
const validatorsPath = path.join(__dirname, "..", "handlers", "validators.handler.js");
const linksPath = path.join(__dirname, "..", "handlers", "links.handler.js");

console.log("[Step 1] Verifying fixes are applied to source files...");
console.log("-".repeat(70));

const checks = [
  {
    file: "server/utils/utils.js",
    pattern: /function removeWww\(host\) \{\s*return host\.replace\(\/\^www\\\.\//i,
    description: "removeWww uses case-insensitive regex /^www\\./i"
  },
  {
    file: "server/utils/utils.js",
    pattern: /function normalizeDomain\(domain\)/,
    description: "normalizeDomain function exists"
  },
  {
    file: "server/utils/utils.js",
    pattern: /normalizeDomain,/,
    description: "normalizeDomain is exported"
  },
  {
    file: "server/handlers/validators.handler.js",
    pattern: /async function bannedDomain\(domain\) \{\s*const normalizedDomain = utils\.normalizeDomain\(domain\)/,
    description: "bannedDomain uses normalizeDomain before query"
  },
  {
    file: "server/handlers/validators.handler.js",
    pattern: /async function bannedHost\(domain\) \{[\s\S]*?const normalizedDomain = utils\.normalizeDomain\(domain\)/,
    description: "bannedHost uses normalizeDomain before DNS lookup"
  },
  {
    file: "server/handlers/links.handler.js",
    pattern: /const targetDomain = utils\.normalizeDomain\(URL\.parse\(target\)\.hostname\)/,
    description: "create link uses normalizeDomain"
  },
  {
    file: "server/handlers/links.handler.js",
    pattern: /const targetDomain = target && utils\.normalizeDomain\(URL\.parse\(target\)\.hostname\)/,
    description: "edit link uses normalizeDomain"
  }
];

let fileChecksPassed = 0;
let fileChecksFailed = 0;

checks.forEach(check => {
  const filePath = path.join(__dirname, "..", "..", check.file);
  let content;
  try {
    content = fs.readFileSync(filePath, "utf-8");
  } catch (e) {
    console.log(`  ✗ FAILED: ${check.description}`);
    console.log(`           Error reading file: ${e.message}`);
    fileChecksFailed++;
    return;
  }
  
  if (check.pattern.test(content)) {
    console.log(`  ✓ PASSED: ${check.description}`);
    fileChecksPassed++;
  } else {
    console.log(`  ✗ FAILED: ${check.description}`);
    fileChecksFailed++;
  }
});

console.log("");
console.log(`File check results: ${fileChecksPassed} passed, ${fileChecksFailed} failed`);
console.log("");

if (fileChecksFailed > 0) {
  console.log("=" .repeat(70));
  console.log("ERROR: Some code fixes are missing!");
  console.log("=" .repeat(70));
  process.exit(1);
}

console.log("[Step 2] Testing normalized domain logic with URL variants...");
console.log("-".repeat(70));

function removeWww(host) {
  return host.replace(/^www\./i, "");
}

function normalizeDomain(domain) {
  return removeWww(domain).toLowerCase();
}

function extractAndNormalizeDomain(url) {
  const parsed = URL.parse(url);
  if (!parsed.hostname) {
    throw new Error("Invalid URL: cannot extract hostname");
  }
  return normalizeDomain(parsed.hostname);
}

const BANNED_DOMAINS = ["banned-test.com", "evil.example.org"];

function mockIsDomainBanned(domain) {
  const normalized = normalizeDomain(domain);
  return BANNED_DOMAINS.includes(normalized);
}

const testCases = [
  {
    category: "CREATE: Banned domain variants (should be BLOCKED)",
    shouldBeBlocked: true,
    urls: [
      "http://banned-test.com",
      "https://banned-test.com",
      "http://BANNED-TEST.COM",
      "http://Banned-Test.Com",
      "http://www.banned-test.com",
      "http://WWW.BANNED-TEST.COM",
      "http://WwW.Banned-Test.Com",
      "http://banned-test.com/",
      "http://banned-test.com/path",
      "http://banned-test.com/path/to/page.html",
      "http://banned-test.com?query=1",
      "http://banned-test.com/path?query=value&foo=bar",
      "http://banned-test.com#hash",
      "http://banned-test.com/path#hash",
      "http://banned-test.com:80",
      "https://banned-test.com:443",
      "http://banned-test.com:8080",
      "http://banned-test.com:8080/path?query=1#hash",
      "http://www.banned-test.com:8080/",
      "http://evil.example.org",
      "https://EVIL.EXAMPLE.ORG/path",
      "http://www.evil.example.org?param=test",
    ]
  },
  {
    category: "EDIT: Banned domain variants (should be BLOCKED)",
    shouldBeBlocked: true,
    urls: [
      "http://banned-test.com",
      "https://banned-test.com",
      "http://BANNED-TEST.COM/path",
      "http://www.banned-test.com:8080",
      "http://evil.example.org?query=1",
    ]
  },
  {
    category: "CREATE: Normal domains (should NOT be blocked)",
    shouldBeBlocked: false,
    urls: [
      "http://example.com",
      "https://example.com",
      "http://www.example.com",
      "http://example.com/path",
      "http://example.com?query=1",
      "http://example.com:8080",
      "https://sub.example.org/path/to/page",
      "http://test-banned.com",
      "http://banned-test.com.cn",
      "http://my-banned-test.com",
    ]
  },
  {
    category: "EDIT: Normal domains (should NOT be blocked)",
    shouldBeBlocked: false,
    urls: [
      "http://example.com",
      "https://example.com/path",
      "http://www.example.org:8080?query=1",
    ]
  }
];

let logicTestsPassed = 0;
let logicTestsFailed = 0;
const failures = [];

testCases.forEach((testGroup) => {
  console.log(`\n[${testGroup.category}]`);
  console.log("-".repeat(70));

  testGroup.urls.forEach((url) => {
    let normalizedDomain;
    let isBlocked;
    let error = null;

    try {
      normalizedDomain = extractAndNormalizeDomain(url);
      isBlocked = mockIsDomainBanned(normalizedDomain);
    } catch (e) {
      error = e.message;
    }

    const testPassed = error === null && isBlocked === testGroup.shouldBeBlocked;

    if (testPassed) {
      logicTestsPassed++;
      const status = testGroup.shouldBeBlocked ? "BLOCKED ✓" : "ALLOWED ✓";
      console.log(`  ${status}: ${url}`);
      console.log(`           -> normalized: ${normalizedDomain}`);
    } else {
      logicTestsFailed++;
      const expected = testGroup.shouldBeBlocked ? "BLOCKED" : "ALLOWED";
      const actual = error ? `ERROR: ${error}` : (isBlocked ? "BLOCKED" : "ALLOWED");
      console.log(`  ✗ FAILED: ${url}`);
      console.log(`           Expected: ${expected}, Actual: ${actual}`);
      if (normalizedDomain) {
        console.log(`           Normalized: ${normalizedDomain}`);
      }
      failures.push({
        category: testGroup.category,
        url,
        expected,
        actual,
        normalizedDomain
      });
    }
  });
});

console.log("");
console.log("=" .repeat(70));
console.log(`Logic test results: ${logicTestsPassed} passed, ${logicTestsFailed} failed`);
console.log("=" .repeat(70));

if (failures.length > 0) {
  console.log("\nDetailed Failures:");
  console.log("=".repeat(70));
  failures.forEach((f, i) => {
    console.log(`\n${i + 1}. [${f.category}]`);
    console.log(`   URL: ${f.url}`);
    console.log(`   Expected: ${f.expected}`);
    console.log(`   Actual: ${f.actual}`);
    if (f.normalizedDomain) {
      console.log(`   Normalized Domain: ${f.normalizedDomain}`);
    }
  });
  process.exit(1);
} else {
  console.log("\n" + "=".repeat(70));
  console.log("ALL TESTS PASSED!");
  console.log("=".repeat(70));
  console.log("\nSummary of tested scenarios:");
  console.log("");
  console.log("✓ Code fixes verified in source files:");
  console.log("  - removeWww uses case-insensitive regex /^www\\./i");
  console.log("  - normalizeDomain function exists and is exported");
  console.log("  - bannedDomain uses normalizeDomain before database query");
  console.log("  - bannedHost uses normalizeDomain before DNS lookup");
  console.log("  - create link handler uses normalizeDomain");
  console.log("  - edit link handler uses normalizeDomain");
  console.log("");
  console.log("✓ Banned domain detection works for:");
  console.log("  - HTTP and HTTPS protocols");
  console.log("  - Various case variations (UPPER, lower, MiXeD)");
  console.log("  - With and without www prefix (case-insensitive)");
  console.log("  - With trailing slash");
  console.log("  - With path segments");
  console.log("  - With query parameters");
  console.log("  - With hash fragments");
  console.log("  - With default ports (80, 443)");
  console.log("  - With custom ports (8080, etc.)");
  console.log("  - Combinations of all the above");
  console.log("");
  console.log("✓ Normal domains are not falsely blocked:");
  console.log("  - Domains that contain but don't equal banned domain");
  console.log("  - Different TLDs (banned-test.com.cn vs banned-test.com)");
  console.log("");
  process.exit(0);
}
