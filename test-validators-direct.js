const express = require('express');
const { body, validationResult } = require('express-validator');
const http = require('http');

process.env.JWT_SECRET = "test-secret-key-12345";
process.env.DEFAULT_DOMAIN = "localhost:3000";

const mockDomains = {
  "user1-domain.com": { id: 1, address: "user1-domain.com", user_id: 1, banned: false },
  "user2-domain.com": { id: 2, address: "user2-domain.com", user_id: 2, banned: false },
  "banned-domain.com": { id: 3, address: "banned-domain.com", user_id: 1, banned: true }
};

const mockUsers = {
  1: { id: 1, email: "user1@test.com" },
  2: { id: 2, email: "user2@test.com" }
};

const mockQuery = {
  domain: {
    find: async function(match) {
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
  }
};

function checkUser(value, { req }) {
  return !!req.user;
}

const env = {
  DEFAULT_DOMAIN: process.env.DEFAULT_DOMAIN || "localhost:3000"
};

const createLinkValidators = [
  body("target")
    .exists({ checkNull: true, checkFalsy: true })
    .withMessage("Target is missing.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Maximum URL length is 2040."),
  body("domain")
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer(value => value === env.DEFAULT_DOMAIN ? null : value)
    .custom(checkUser)
    .withMessage("Only users can use this field.")
    .isString()
    .withMessage("Domain should be string.")
    .customSanitizer(value => value.toLowerCase())
    .custom(async (address, { req }) => {
      const domain = await mockQuery.domain.find({
        address,
        user_id: req.user.id
      });
      req.body.fetched_domain = domain || null;

      if (!domain) {
        const domainExists = await mockQuery.domain.find({ address });
        if (domainExists && domainExists.banned) {
          return Promise.reject("Domain is banned.");
        }
        return Promise.reject();
      }
      
      if (domain.banned) {
        return Promise.reject("Domain is banned.");
      }
    })
    .withMessage("You can't use this domain.")
];

const app = express();
app.use(express.json());

let testResults = [];
let testCount = 0;

function test(name, fn) {
  testCount++;
  console.log(`\nTest ${testCount}: ${name}`);
  try {
    const result = fn();
    if (result instanceof Promise) {
      return result
        .then(() => {
          console.log("  ✅ PASSED");
          testResults.push({ name, passed: true });
        })
        .catch(err => {
          console.log("  ❌ FAILED:", err.message);
          testResults.push({ name, passed: false, error: err.message });
        });
    } else {
      console.log("  ✅ PASSED");
      testResults.push({ name, passed: true });
    }
  } catch (err) {
    console.log("  ❌ FAILED:", err.message);
    testResults.push({ name, passed: false, error: err.message });
  }
}

async function runValidation(reqBody, user) {
  return new Promise((resolve, reject) => {
    const req = {
      body: { ...reqBody },
      user: user,
      headers: { 'content-type': 'application/json' }
    };
    const res = {
      locals: {}
    };
    
    let chain = Promise.resolve();
    
    for (const validator of createLinkValidators) {
      chain = chain.then(() => {
        return new Promise((resolve, reject) => {
          const next = (err) => {
            if (err) reject(err);
            else resolve();
          };
          validator(req, res, next);
        });
      });
    }
    
    chain
      .then(() => {
        const errors = validationResult(req);
        if (errors.isEmpty()) {
          resolve({ success: true, fetched_domain: req.body.fetched_domain });
        } else {
          const errs = errors.array();
          resolve({ 
            success: false, 
            errors: errs,
            firstError: errs[0]?.msg
          });
        }
      })
      .catch(err => {
        reject(err);
      });
  });
}

async function runTests() {
  console.log("=".repeat(70));
  console.log("Custom Domain Permission Tests - Using Real Express-Validator");
  console.log("=".repeat(70));
  
  const user1 = { id: 1, email: "user1@test.com" };
  const user2 = { id: 2, email: "user2@test.com" };

  console.log("\n--- Test Scenarios for Creating Short Links ---");

  await test("User1 creates link with their own domain (user1-domain.com) - should SUCCEED", async () => {
    const result = await runValidation({
      target: "https://example.com/page1",
      domain: "user1-domain.com"
    }, user1);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got: ${result.firstError}`);
    }
    if (!result.fetched_domain || result.fetched_domain.address !== "user1-domain.com") {
      throw new Error("Expected fetched_domain to be set correctly");
    }
  });

  await test("User1 tries to use user2's domain (user2-domain.com) - should FAIL with 'You can't use this domain.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page2",
      domain: "user2-domain.com"
    }, user1);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "You can't use this domain.") {
      throw new Error(`Expected error 'You can't use this domain.' but got: ${result.firstError}`);
    }
  });

  await test("User1 tries to use their banned domain (banned-domain.com) - should FAIL with 'Domain is banned.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page3",
      domain: "banned-domain.com"
    }, user1);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "Domain is banned.") {
      throw new Error(`Expected error 'Domain is banned.' but got: ${result.firstError}`);
    }
  });

  await test("User2 tries to use a banned domain (banned-domain.com) that belongs to user1 - should FAIL with 'Domain is banned.'", async () => {
    const result = await runValidation({
      target: "https://example.com/page4",
      domain: "banned-domain.com"
    }, user2);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (result.success) {
      throw new Error("Expected validation to fail but it succeeded");
    }
    if (result.firstError !== "Domain is banned.") {
      throw new Error(`Expected error 'Domain is banned.' but got: ${result.firstError}`);
    }
  });

  await test("User1 creates link with DEFAULT domain (no domain parameter) - should SUCCEED", async () => {
    const result = await runValidation({
      target: "https://example.com/page5"
    }, user1);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got: ${result.firstError}`);
    }
  });

  await test("User1 creates link explicitly passing DEFAULT_DOMAIN - should SUCCEED (sanitized to null)", async () => {
    const result = await runValidation({
      target: "https://example.com/page6",
      domain: "localhost:3000"
    }, user1);
    
    console.log("  Result:", JSON.stringify(result, null, 2));
    
    if (!result.success) {
      throw new Error(`Expected success but got: ${result.firstError}`);
    }
  });

  console.log("\n" + "=".repeat(70));
  console.log("TEST SUMMARY");
  console.log("=".repeat(70));
  
  const passed = testResults.filter(r => r.passed).length;
  const failed = testResults.filter(r => !r.passed).length;
  
  console.log(`\nTotal: ${testCount} tests`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  
  if (failed > 0) {
    console.log("\nFailed tests:");
    testResults.filter(r => !r.passed).forEach(r => {
      console.log(`  - ${r.name}: ${r.error}`);
    });
    process.exit(1);
  } else {
    console.log("\n✅ All tests passed!");
    process.exit(0);
  }
}

runTests().catch(err => {
  console.error("\n❌ Test runner error:", err);
  process.exit(1);
});
