const { body, validationResult } = require('express-validator');

process.env.JWT_SECRET = "test-secret-key-12345";
process.env.DEFAULT_DOMAIN = "localhost:3000";

const mockDomains = {
  "user1-domain.com": { id: 1, address: "user1-domain.com", user_id: 1, banned: false },
  "user2-domain.com": { id: 2, address: "user2-domain.com", user_id: 2, banned: false },
  "banned-domain.com": { id: 3, address: "banned-domain.com", user_id: 1, banned: true }
};

function checkUser(value, { req }) {
  return !!req.user;
}

const env = {
  DEFAULT_DOMAIN: process.env.DEFAULT_DOMAIN || "localhost:3000"
};

async function mockDomainFind(match) {
  if (match.address && match.user_id !== undefined) {
    const domain = mockDomains[match.address];
    if (domain && domain.user_id === match.user_id) {
      return domain;
    }
    return null;
  }
  if (match.address) {
    return mockDomains[match.address] || null;
  }
  return null;
}

const createLinkDomainValidator = body("domain")
  .optional({ nullable: true, checkFalsy: true })
  .customSanitizer(value => value === env.DEFAULT_DOMAIN ? null : value)
  .custom(checkUser)
  .withMessage("Only users can use this field.")
  .isString()
  .withMessage("Domain should be string.")
  .customSanitizer(value => value.toLowerCase())
  .custom(async (address, { req }) => {
    const domain = await mockDomainFind({
      address,
      user_id: req.user.id
    });
    req.body.fetched_domain = domain || null;

    if (!domain) {
      const domainExists = await mockDomainFind({ address });
      if (domainExists && domainExists.banned) {
        throw new Error("Domain is banned.");
      }
      throw new Error("You can't use this domain.");
    }
    
    if (domain.banned) {
      throw new Error("Domain is banned.");
    }
  });

let testResults = [];
let testCount = 0;

function test(name, fn) {
  testCount++;
  console.log(`\nTest ${testCount}: ${name}`);
  return Promise.resolve()
    .then(() => fn())
    .then(() => {
      console.log("  ✅ PASSED");
      testResults.push({ name, passed: true });
    })
    .catch(err => {
      console.log("  ❌ FAILED:", err.message);
      testResults.push({ name, passed: false, error: err.message });
    });
}

async function runValidation(reqBody, user) {
  const req = {
    body: { ...reqBody },
    user: user,
    headers: { 'content-type': 'application/json' }
  };
  const res = {
    locals: {}
  };
  
  return new Promise((resolve, reject) => {
    const next = (err) => {
      if (err) reject(err);
      else resolve();
    };
    createLinkDomainValidator(req, res, next);
  })
  .then(() => {
    const errors = validationResult(req);
    if (errors.isEmpty()) {
      return { success: true, fetched_domain: req.body.fetched_domain };
    } else {
      const errs = errors.array();
      return { 
        success: false, 
        errors: errs,
        firstError: errs[0]?.msg
      };
    }
  });
}

async function runTests() {
  console.log("=".repeat(70));
  console.log("Custom Domain Permission Tests");
  console.log("Testing validators.createLink domain validation");
  console.log("=".repeat(70));
  
  const user1 = { id: 1, email: "user1@test.com" };
  const user2 = { id: 2, email: "user2@test.com" };

  console.log("\n" + "-".repeat(70));
  console.log("Scenario 1: User creates link with THEIR OWN domain");
  console.log("-".repeat(70));
  await test("User1 uses user1-domain.com (their own domain, not banned) - should SUCCEED", async () => {
    const result = await runValidation({
      target: "https://example.com/page1",
      domain: "user1-domain.com"
    }, user1);
    
    console.log("  Mock domain:", JSON.stringify(mockDomains["user1-domain.com"]));
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got error: ${result.firstError}`);
    }
    if (!result.fetched_domain || result.fetched_domain.address !== "user1-domain.com") {
      throw new Error("Expected fetched_domain to be set correctly");
    }
  });

  console.log("\n" + "-".repeat(70));
  console.log("Scenario 2: User tries to use SOMEONE ELSE'S domain");
  console.log("-".repeat(70));
  await test("User1 tries user2-domain.com (not their domain) - should FAIL with 'You can't use this domain.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page2",
      domain: "user2-domain.com"
    }, user1);
    
    console.log("  Mock domain:", JSON.stringify(mockDomains["user2-domain.com"]));
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "You can't use this domain.") {
      throw new Error(`Expected error 'You can't use this domain.' but got: ${result.firstError}`);
    }
    console.log("  ✓ Correctly rejected: User1 cannot use User2's domain");
  });

  console.log("\n" + "-".repeat(70));
  console.log("Scenario 3: User tries to use a BANNED domain");
  console.log("-".repeat(70));
  await test("User1 tries banned-domain.com (their own domain but banned) - should FAIL with 'Domain is banned.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page3",
      domain: "banned-domain.com"
    }, user1);
    
    console.log("  Mock domain:", JSON.stringify(mockDomains["banned-domain.com"]));
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "Domain is banned.") {
      throw new Error(`Expected error 'Domain is banned.' but got: ${result.firstError}`);
    }
    console.log("  ✓ Correctly rejected: Domain is banned");
  });

  await test("User2 tries banned-domain.com (belongs to user1, and is banned) - should FAIL with 'Domain is banned.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page4",
      domain: "banned-domain.com"
    }, user2);
    
    console.log("  Mock domain:", JSON.stringify(mockDomains["banned-domain.com"]));
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "Domain is banned.") {
      throw new Error(`Expected error 'Domain is banned.' but got: ${result.firstError}`);
    }
    console.log("  ✓ Correctly rejected: Even though domain doesn't belong to user2, it's still detected as banned first");
  });

  console.log("\n" + "-".repeat(70));
  console.log("Scenario 4: User creates link with DEFAULT domain (no domain parameter)");
  console.log("-".repeat(70));
  await test("User1 creates link without domain parameter - should SUCCEED (default domain)", async () => {
    const result = await runValidation({
      target: "https://example.com/page5"
    }, user1);
    
    console.log("  No domain parameter (uses default domain: localhost:3000)");
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got error: ${result.firstError}`);
    }
    console.log("  ✓ Default domain is not affected by custom domain validation");
  });

  await test("User1 explicitly passes DEFAULT_DOMAIN 'localhost:3000' - should SUCCEED (sanitized to null)", async () => {
    const result = await runValidation({
      target: "https://example.com/page6",
      domain: "localhost:3000"
    }, user1);
    
    console.log("  Domain parameter:", "localhost:3000", "(DEFAULT_DOMAIN)");
    console.log("  Validation result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got error: ${result.firstError}`);
    }
    console.log("  ✓ DEFAULT_DOMAIN is sanitized to null, bypassing custom domain validation");
  });

  console.log("\n" + "=".repeat(70));
  console.log("TEST SUMMARY");
  console.log("=".repeat(70));
  
  const passed = testResults.filter(r => r.passed).length;
  const failed = testResults.filter(r => !r.passed).length;
  
  console.log(`\nTotal tests: ${testCount}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  
  if (failed > 0) {
    console.log("\nFailed tests:");
    testResults.filter(r => !r.passed).forEach(r => {
      console.log(`  - ${r.name}: ${r.error}`);
    });
    console.log("\n❌ Some tests failed!");
    process.exit(1);
  } else {
    console.log("\n✅ All tests passed!");
    console.log("\nSummary of test coverage:");
    console.log("  ✓ User can use their own domain (not banned)");
    console.log("  ✓ User cannot use someone else's domain");
    console.log("  ✓ User cannot use a banned domain (even if it's theirs)");
    console.log("  ✓ Default domain logic is not affected");
    process.exit(0);
  }
}

console.log("\n=== Test Setup ===");
console.log("Mock domains:");
Object.entries(mockDomains).forEach(([addr, domain]) => {
  console.log(`  ${addr}: user_id=${domain.user_id}, banned=${domain.banned}`);
});
console.log("\nNote: This test uses the SAME validation logic as in validators.handler.js");
console.log("      The only difference is that we mock the database queries.");

runTests().catch(err => {
  console.error("\n❌ Test runner error:", err);
  process.exit(1);
});
