const URL = require("node:url");

function removeWww(host) {
  return host.replace(/^www\./i, "");
}

function normalizeDomain(domain) {
  return removeWww(domain).toLowerCase();
}

const BANNED_DOMAINS = ["banned.com", "evil.example.org"];

function isDomainBanned(domain) {
  const normalized = normalizeDomain(domain);
  return BANNED_DOMAINS.includes(normalized);
}

function extractDomainFromUrl(url) {
  const parsed = URL.parse(url);
  return parsed.hostname;
}

const testCases = [
  {
    name: "Normalize domain tests",
    tests: [
      { input: "example.com", expected: "example.com" },
      { input: "Example.COM", expected: "example.com" },
      { input: "EXAMPLE.COM", expected: "example.com" },
      { input: "www.example.com", expected: "example.com" },
      { input: "WWW.example.com", expected: "example.com" },
      { input: "WwW.ExAmPlE.CoM", expected: "example.com" },
      { input: "sub.example.com", expected: "sub.example.com" },
      { input: "www.sub.example.com", expected: "sub.example.com" },
    ]
  },
  {
    name: "URL parsing tests (hostname extraction)",
    tests: [
      { input: "http://example.com", expected: "example.com" },
      { input: "https://example.com", expected: "example.com" },
      { input: "http://example.com/", expected: "example.com" },
      { input: "http://example.com/path", expected: "example.com" },
      { input: "http://example.com/path/to/page", expected: "example.com" },
      { input: "http://example.com?query=1", expected: "example.com" },
      { input: "http://example.com/path?query=1#hash", expected: "example.com" },
      { input: "http://example.com:80", expected: "example.com" },
      { input: "https://example.com:443", expected: "example.com" },
      { input: "http://example.com:8080", expected: "example.com" },
      { input: "http://Example.COM:8080/path", expected: "example.com" },
    ]
  },
  {
    name: "Banned domain detection tests (should be blocked)",
    shouldBlock: true,
    tests: [
      { url: "http://banned.com" },
      { url: "https://banned.com" },
      { url: "http://BANNED.COM" },
      { url: "http://Banned.Com" },
      { url: "http://www.banned.com" },
      { url: "http://WWW.BANNED.COM" },
      { url: "http://banned.com/" },
      { url: "http://banned.com/path" },
      { url: "http://banned.com/path/to/page" },
      { url: "http://banned.com?query=1" },
      { url: "http://banned.com/path?query=1#hash" },
      { url: "http://banned.com:80" },
      { url: "https://banned.com:443" },
      { url: "http://banned.com:8080" },
      { url: "http://www.banned.com:8080/path?query=1" },
      { url: "http://evil.example.org" },
      { url: "https://EVIL.EXAMPLE.ORG/path" },
      { url: "http://www.evil.example.org/" },
    ]
  },
  {
    name: "Normal domain tests (should NOT be blocked)",
    shouldBlock: false,
    tests: [
      { url: "http://example.com" },
      { url: "https://example.com" },
      { url: "http://www.example.com" },
      { url: "http://example.com/path" },
      { url: "http://example.com?query=1" },
      { url: "http://good.example.org" },
      { url: "https://sub.example.com/path/to/page" },
    ]
  }
];

let passed = 0;
let failed = 0;
const failures = [];

console.log("=" .repeat(60));
console.log("Testing Domain Normalization and Ban Check");
console.log("=" .repeat(60));
console.log("");

testCases.forEach((testGroup) => {
  console.log(`[${testGroup.name}]`);
  console.log("-".repeat(40));

  testGroup.tests.forEach((test, index) => {
    let result;
    let expected;
    let testDesc;

    if (testGroup.shouldBlock !== undefined) {
      const hostname = extractDomainFromUrl(test.url);
      result = isDomainBanned(hostname);
      expected = testGroup.shouldBlock;
      testDesc = `URL: ${test.url}`;
    } else {
      result = testGroup.name.includes("Normalize") 
        ? normalizeDomain(test.input) 
        : extractDomainFromUrl(test.input);
      expected = test.expected;
      testDesc = `Input: ${test.input}`;
    }

    const passedTest = result === expected;
    if (passedTest) {
      passed++;
      console.log(`  ✓ ${testDesc}`);
    } else {
      failed++;
      const msg = `  ✗ ${testDesc} -> Expected: ${expected}, Got: ${result}`;
      console.log(msg);
      failures.push({
        group: testGroup.name,
        test: testDesc,
        expected,
        actual: result
      });
    }
  });
  console.log("");
});

console.log("=" .repeat(60));
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log("=" .repeat(60));

if (failures.length > 0) {
  console.log("\nFailures:");
  failures.forEach((f, i) => {
    console.log(`\n${i + 1}. [${f.group}]`);
    console.log(`   Test: ${f.test}`);
    console.log(`   Expected: ${f.expected}`);
    console.log(`   Actual: ${f.actual}`);
  });
  process.exit(1);
} else {
  console.log("\nAll tests passed! ✓");
  process.exit(0);
}
