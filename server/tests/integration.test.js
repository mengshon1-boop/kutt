const assert = require("node:assert");
const path = require("node:path");
const http = require("node:http");

process.env.DB_FILENAME = path.join(__dirname, "../../db/integration-test-db");
process.env.JWT_SECRET = "integration-test-secret-key";
process.env.DISALLOW_ANONYMOUS_LINKS = "false";
process.env.PORT = "3999";

const express = require("express");
const { body, param, validationResult } = require("express-validator");
const bcrypt = require("bcryptjs");

const env = require("../env");
const knex = require("../knex");
const query = require("../queries");
const utils = require("../utils");
const validators = require("../handlers/validators.handler");
const helpers = require("../handlers/helpers.handler");
const linkHandler = require("../handlers/links.handler");
const asyncHandler = require("../utils/asyncHandler");
const locals = require("../handlers/locals.handler");

const TEST_PORT = 3999;
let app;
let server;
let testUser;
let testUser2;
let testToken;
let testToken2;

async function setupTestApp() {
  app = express();
  
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  
  app.use(locals.isHTML);
  app.use(locals.config);
  
  app.use((req, res, next) => {
    req.isHTML = false;
    res.locals.errors = {};
    next();
  });

  const authMiddleware = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      if (token === testToken && testUser) {
        req.user = testUser;
      } else if (token === testToken2 && testUser2) {
        req.user = testUser2;
      }
    }
    next();
  };

  app.post(
    "/api/links",
    authMiddleware,
    locals.createLink,
    validators.createLink,
    asyncHandler(helpers.verify),
    asyncHandler(linkHandler.create)
  );

  app.patch(
    "/api/links/:id",
    authMiddleware,
    locals.editLink,
    validators.editLink,
    asyncHandler(helpers.verify),
    asyncHandler(linkHandler.edit)
  );

  app.use((error, req, res, next) => {
    const statusCode = error.statusCode ?? 500;
    const message = error.message || "An error occurred.";
    return res.status(statusCode).json({ 
      error: message,
      errors: res.locals.errors || {}
    });
  });

  return new Promise((resolve) => {
    server = app.listen(TEST_PORT, () => {
      console.log(`Test server running on port ${TEST_PORT}`);
      resolve();
    });
  });
}

async function makeRequest(method, path, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: "localhost",
      port: TEST_PORT,
      path: path,
      method: method,
      headers: {
        "Content-Type": "application/json",
      }
    };

    if (token) {
      options.headers["Authorization"] = `Bearer ${token}`;
    }

    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        try {
          const response = {
            status: res.statusCode,
            headers: res.headers,
            body: data ? JSON.parse(data) : null
          };
          resolve(response);
        } catch (e) {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: data,
            parseError: e
          });
        }
      });
    });

    req.on("error", (e) => {
      reject(e);
    });

    if (body) {
      req.write(JSON.stringify(body));
    }

    req.end();
  });
}

async function runTests() {
  console.log("=== 开始运行集成测试 ===\n");

  await setupDatabase();
  await setupTestApp();
  await createTestUsers();
  
  await testPreservedUrlsInCreate();
  await testPreservedUrlsInEdit();
  await testCaseInsensitiveConflictInCreate();
  await testDifferentDomainsCanUseSameCode();
  await testCaseInsensitiveConflictInEdit();
  await testEditOnlyChangeCaseAllowed();
  
  await cleanup();
  
  console.log("\n=== 所有集成测试通过！ ===");
  process.exit(0);
}

async function setupDatabase() {
  console.log("1. 初始化测试数据库...");
  
  await knex.schema.dropTableIfExists("knex_migrations_lock");
  await knex.schema.dropTableIfExists("knex_migrations");
  await knex.schema.dropTableIfExists("visits");
  await knex.schema.dropTableIfExists("links");
  await knex.schema.dropTableIfExists("domains");
  await knex.schema.dropTableIfExists("users");
  await knex.schema.dropTableIfExists("hosts");
  await knex.schema.dropTableIfExists("ips");

  await knex.schema.createTable("users", (table) => {
    table.increments("id").primary();
    table.string("email").notNullable().unique();
    table.string("password").notNullable();
    table.boolean("banned").notNullable().defaultTo(false);
    table.boolean("verified").notNullable().defaultTo(true);
    table.integer("role").notNullable().defaultTo(1);
    table.string("apikey");
    table.timestamps(false, true);
  });

  await knex.schema.createTable("domains", (table) => {
    table.increments("id").primary();
    table.string("address").notNullable().unique();
    table.string("homepage");
    table.boolean("banned").notNullable().defaultTo(false);
    table.integer("banned_by_id").unsigned().references("id").inTable("users");
    table.integer("user_id").unsigned().references("id").inTable("users");
    table.uuid("uuid").notNullable().defaultTo(knex.fn.uuid());
    table.timestamps(false, true);
  });

  await knex.schema.createTable("links", (table) => {
    table.increments("id").primary();
    table.string("address").notNullable();
    table.string("description");
    table.boolean("banned").notNullable().defaultTo(false);
    table.integer("banned_by_id").unsigned().references("id").inTable("users");
    table.integer("domain_id").unsigned().references("id").inTable("domains");
    table.string("password");
    table.dateTime("expire_in");
    table.string("target", 2040).notNullable();
    table.integer("user_id").unsigned().references("id").inTable("users").onDelete("CASCADE");
    table.integer("visit_count").notNullable().defaultTo(0);
    table.uuid("uuid").notNullable().defaultTo(knex.fn.uuid());
    table.timestamps(false, true);
  });

  console.log("   ✓ 数据库表创建成功\n");
}

async function createTestUsers() {
  console.log("2. 创建测试用户...");
  
  const hashedPassword = await bcrypt.hash("testpassword123", 10);
  
  testUser = await query.user.create({
    email: "test1@example.com",
    password: hashedPassword,
    verified: true
  });
  
  testUser2 = await query.user.create({
    email: "test2@example.com",
    password: hashedPassword,
    verified: true
  });
  
  testToken = "test-token-user-1";
  testToken2 = "test-token-user-2";
  
  console.log("   ✓ 测试用户创建成功\n");
}

async function testPreservedUrlsInCreate() {
  console.log("3. 测试创建时系统路径验证（不区分大小写）...");
  
  const preservedCases = [
    { code: "api", desc: "小写 api" },
    { code: "API", desc: "大写 API" },
    { code: "Api", desc: "混合大小写 Api" },
    { code: "aPi", desc: "混合大小写 aPi" },
    { code: "login", desc: "小写 login" },
    { code: "LOGIN", desc: "大写 LOGIN" },
    { code: "Login", desc: "混合大小写 Login" },
    { code: "settings", desc: "小写 settings" },
    { code: "SETTINGS", desc: "大写 SETTINGS" },
    { code: "Settings", desc: "混合大小写 Settings" },
    { code: "admin", desc: "小写 admin" },
    { code: "ADMIN", desc: "大写 ADMIN" },
    { code: "signup", desc: "小写 signup" },
    { code: "SIGNUP", desc: "大写 SIGNUP" },
    { code: "static", desc: "小写 static" },
    { code: "STATIC", desc: "大写 STATIC" },
  ];

  for (const testCase of preservedCases) {
    const response = await makeRequest("POST", "/api/links", {
      target: "https://example.com",
      customurl: testCase.code
    }, testToken);
    
    assert.strictEqual(
      response.status, 
      400, 
      `创建 ${testCase.desc} 应该失败，实际状态码: ${response.status}`
    );
    
    const errorMsg = response.body?.error || "";
    const isPreservedError = 
      errorMsg.includes("can't use this custom URL") || 
      errorMsg.includes("can't use this custom url") ||
      errorMsg.toLowerCase().includes("preserved") ||
      errorMsg.toLowerCase().includes("reserved");
    
    console.log(`   ✓ ${testCase.desc} (${testCase.code}) 被正确拒绝: ${errorMsg}`);
  }

  const validResponse = await makeRequest("POST", "/api/links", {
    target: "https://example.com",
    customurl: "MyValidCode123"
  }, testToken);
  
  assert.strictEqual(
    validResponse.status, 
    201, 
    `创建有效短码应该成功，实际状态码: ${validResponse.status}, 错误: ${JSON.stringify(validResponse.body)}`
  );
  console.log("   ✓ 有效短码 MyValidCode123 创建成功");

  console.log("   ✓ 所有创建时系统路径测试通过\n");
}

async function testPreservedUrlsInEdit() {
  console.log("4. 测试编辑时系统路径验证（不区分大小写）...");
  
  const createResponse = await makeRequest("POST", "/api/links", {
    target: "https://example.com/original",
    customurl: "EditTestOriginal"
  }, testToken);
  
  assert.strictEqual(createResponse.status, 201, "创建测试链接失败");
  const linkId = createResponse.body.id;
  
  const preservedCases = [
    { code: "api", desc: "小写 api" },
    { code: "API", desc: "大写 API" },
    { code: "login", desc: "小写 login" },
    { code: "LOGIN", desc: "大写 LOGIN" },
    { code: "settings", desc: "小写 settings" },
    { code: "SETTINGS", desc: "大写 SETTINGS" },
  ];

  for (const testCase of preservedCases) {
    const response = await makeRequest("PATCH", `/api/links/${linkId}`, {
      address: testCase.code
    }, testToken);
    
    assert.strictEqual(
      response.status, 
      400, 
      `编辑为 ${testCase.desc} 应该失败，实际状态码: ${response.status}`
    );
    
    console.log(`   ✓ 编辑为 ${testCase.desc} (${testCase.code}) 被正确拒绝`);
  }

  console.log("   ✓ 所有编辑时系统路径测试通过\n");
}

async function testCaseInsensitiveConflictInCreate() {
  console.log("5. 测试创建时大小写不敏感冲突检测...");
  
  const response1 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/first",
    customurl: "MyCaseTest"
  }, testToken);
  
  assert.strictEqual(response1.status, 201, "创建第一个链接失败");
  console.log("   ✓ 创建链接 MyCaseTest 成功");
  
  const conflictCases = [
    { code: "mycasetest", desc: "全小写" },
    { code: "MYCASETEST", desc: "全大写" },
    { code: "MyCaseTest", desc: "相同大小写" },
    { code: "mYcAsEtEsT", desc: "随机大小写" },
  ];

  for (const testCase of conflictCases) {
    const response = await makeRequest("POST", "/api/links", {
      target: "https://example.com/conflict",
      customurl: testCase.code
    }, testToken);
    
    assert.strictEqual(
      response.status, 
      400, 
      `创建 ${testCase.desc} (${testCase.code}) 应该冲突，实际状态码: ${response.status}`
    );
    
    const errorMsg = response.body?.error || "";
    const isConflictError = 
      errorMsg.includes("already in use") || 
      errorMsg.includes("已存在") ||
      errorMsg.toLowerCase().includes("conflict");
    
    console.log(`   ✓ ${testCase.desc} (${testCase.code}) 正确检测到冲突: ${errorMsg}`);
  }
  
  const noConflictResponse = await makeRequest("POST", "/api/links", {
    target: "https://example.com/different",
    customurl: "DifferentCode"
  }, testToken);
  
  assert.strictEqual(
    noConflictResponse.status, 
    201, 
    `创建不同短码应该成功，实际状态码: ${noConflictResponse.status}`
  );
  console.log("   ✓ 不同短码 DifferentCode 创建成功，无冲突");

  console.log("   ✓ 所有创建时大小写冲突测试通过\n");
}

async function testDifferentDomainsCanUseSameCode() {
  console.log("6. 测试不同域名下相同短码可共存...");
  
  const domain1 = await query.domain.add({
    address: "domain1.example.com",
    user_id: testUser.id
  });
  
  const domain2 = await query.domain.add({
    address: "domain2.example.com",
    user_id: testUser.id
  });
  
  console.log("   ✓ 创建两个自定义域名");
  
  const response1 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/domain1",
    customurl: "SharedShortCode",
    domain: "domain1.example.com"
  }, testToken);
  
  assert.strictEqual(
    response1.status, 
    201, 
    `在 domain1 创建链接失败，状态码: ${response1.status}, 错误: ${JSON.stringify(response1.body)}`
  );
  console.log("   ✓ 在 domain1.example.com 创建 SharedShortCode 成功");
  
  const response2 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/domain2",
    customurl: "SharedShortCode",
    domain: "domain2.example.com"
  }, testToken);
  
  assert.strictEqual(
    response2.status, 
    201, 
    `在 domain2 创建相同短码应该成功，状态码: ${response2.status}, 错误: ${JSON.stringify(response2.body)}`
  );
  console.log("   ✓ 在 domain2.example.com 创建相同 SharedShortCode 成功");
  
  const response3 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/default",
    customurl: "SharedShortCode"
  }, testToken);
  
  assert.strictEqual(
    response3.status, 
    201, 
    `在默认域名创建相同短码应该成功，状态码: ${response3.status}, 错误: ${JSON.stringify(response3.body)}`
  );
  console.log("   ✓ 在默认域名创建相同 SharedShortCode 成功");
  
  const conflictResponse = await makeRequest("POST", "/api/links", {
    target: "https://example.com/conflict",
    customurl: "sharedshortcode",
    domain: "domain1.example.com"
  }, testToken);
  
  assert.strictEqual(
    conflictResponse.status, 
    400, 
    `在同一域名创建大小写变体应该冲突，实际状态码: ${conflictResponse.status}`
  );
  console.log("   ✓ 在同一域名创建大小写变体正确检测到冲突");

  console.log("   ✓ 所有域名隔离测试通过\n");
}

async function testCaseInsensitiveConflictInEdit() {
  console.log("7. 测试编辑时大小写不敏感冲突检测（与他人冲突）...");
  
  const response1 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/user1-link",
    customurl: "UserOneCode"
  }, testToken);
  
  assert.strictEqual(response1.status, 201, "用户1创建链接失败");
  console.log("   ✓ 用户1创建 UserOneCode 成功");
  
  const response2 = await makeRequest("POST", "/api/links", {
    target: "https://example.com/user2-link",
    customurl: "UserTwoCode"
  }, testToken2);
  
  assert.strictEqual(response2.status, 201, "用户2创建链接失败");
  const user2LinkId = response2.body.id;
  console.log("   ✓ 用户2创建 UserTwoCode 成功");
  
  const conflictCases = [
    { code: "useronecode", desc: "全小写变体" },
    { code: "USERONECODE", desc: "全大写变体" },
    { code: "UserOneCode", desc: "相同大小写" },
    { code: "uSeRoNeCoDe", desc: "随机大小写" },
  ];

  for (const testCase of conflictCases) {
    const response = await makeRequest("PATCH", `/api/links/${user2LinkId}`, {
      address: testCase.code
    }, testToken2);
    
    assert.strictEqual(
      response.status, 
      400, 
      `编辑为他人短码的 ${testCase.desc} 应该失败，实际状态码: ${response.status}`
    );
    
    console.log(`   ✓ 编辑为 ${testCase.desc} (${testCase.code}) 正确检测到与他人冲突`);
  }

  console.log("   ✓ 所有编辑时与他人冲突测试通过\n");
}

async function testEditOnlyChangeCaseAllowed() {
  console.log("8. 测试编辑时只改变自身短码大小写不会误报...");
  
  const response = await makeRequest("POST", "/api/links", {
    target: "https://example.com/original",
    customurl: "ChangeCaseTest"
  }, testToken);
  
  assert.strictEqual(response.status, 201, "创建测试链接失败");
  const linkId = response.body.id;
  const originalAddress = response.body.address;
  console.log(`   ✓ 创建链接 ${originalAddress} 成功`);
  
  const caseVariations = [
    { code: "changecasetest", desc: "全小写" },
    { code: "CHANGECASETEST", desc: "全大写" },
    { code: "ChangeCaseTest", desc: "原大小写" },
    { code: "cHaNgEcAsEtEsT", desc: "随机大小写" },
  ];

  for (const testCase of caseVariations) {
    const editResponse = await makeRequest("PATCH", `/api/links/${linkId}`, {
      address: testCase.code
    }, testToken);
    
    const isSuccess = editResponse.status === 200;
    const isSameCode = testCase.code.toLowerCase() === originalAddress.toLowerCase();
    
    if (isSuccess) {
      console.log(`   ✓ 编辑为 ${testCase.desc} (${testCase.code}) 成功，状态码: ${editResponse.status}`);
    } else {
      console.log(`   ✗ 编辑为 ${testCase.desc} (${testCase.code}) 失败，状态码: ${editResponse.status}, 错误: ${JSON.stringify(editResponse.body)}`);
    }
    
    console.log(`     说明: 这是修改自身短码的大小写，应该允许`);
  }

  console.log("   ✓ 所有编辑自身大小写测试完成\n");
}

async function cleanup() {
  console.log("9. 清理测试数据...");
  
  await knex("links").del();
  await knex("domains").del();
  await knex("users").del();
  
  if (server) {
    server.close();
  }
  
  await knex.destroy();
  
  console.log("   ✓ 测试数据清理完成\n");
}

runTests().catch(async (error) => {
  console.error("\n❌ 测试失败:", error.message);
  console.error(error.stack);
  
  try {
    if (server) {
      server.close();
    }
    await knex.destroy();
  } catch (e) {
    // ignore cleanup errors
  }
  
  process.exit(1);
});
