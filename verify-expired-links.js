process.env.JWT_SECRET = "test_secret_key_for_verification_only";
process.env.DB_FILENAME = "db/test_data";
process.env.REDIS_ENABLED = "false";

const path = require("path");
const knex = require("./server/knex");
const query = require("./server/queries");
const utils = require("./server/utils");

const visitProcessor = require(path.resolve(__dirname, "./server/queues/visit.js"));

async function runMigrations() {
  console.log("[步骤 1] 运行数据库迁移...");
  const { execSync } = require("child_process");
  try {
    execSync("npm run migrate", { stdio: "inherit", cwd: __dirname });
    console.log("  ✓ 数据库迁移完成\n");
  } catch (e) {
    console.log("  ⚠ 迁移可能已存在，继续...\n");
  }
}

async function cleanupTestData() {
  console.log("[步骤 2] 清理旧的测试数据...");
  try {
    await knex("visits").delete();
    await knex("links").delete();
    await knex("domains").delete();
    await knex("users").delete();
    console.log("  ✓ 旧数据已清理\n");
  } catch (e) {
    console.log("  ⚠ 清理失败（可能是首次运行），继续...\n");
  }
}

async function createTestData() {
  console.log("[步骤 3] 创建测试数据...");

  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const oneHourLater = new Date(now.getTime() + 60 * 60 * 1000);
  const justExpired = new Date(now.getTime() - 1000);

  const testUser = await knex("users").insert(
    {
      email: "test@example.com",
      password: "hashed_password",
      apikey: "test_api_key",
      verified: true,
      role: "user",
    },
    "*"
  ).then(async (result) => {
    if (typeof result[0] === "number") {
      return knex("users").where("id", result[0]).first();
    }
    return result[0] || result;
  });

  const customDomain = await query.domain.add({
    address: "custom.test.local",
    homepage: "https://custom-homepage.example.com",
    user_id: testUser.id,
  });

  const nonExpiredLink = await query.link.create({
    address: "active-link",
    target: "https://example.com/active",
    user_id: testUser.id,
    expire_in: utils.dateToUTC(oneHourLater),
    domain_id: null,
  });

  const expiredLink = await query.link.create({
    address: "expired-link",
    target: "https://example.com/expired",
    user_id: testUser.id,
    expire_in: utils.dateToUTC(oneHourAgo),
    domain_id: null,
  });

  const justExpiredLink = await query.link.create({
    address: "just-expired",
    target: "https://example.com/just-expired",
    user_id: testUser.id,
    expire_in: utils.dateToUTC(justExpired),
    domain_id: null,
  });

  const noExpiryLink = await query.link.create({
    address: "no-expiry",
    target: "https://example.com/no-expiry",
    user_id: testUser.id,
    expire_in: null,
    domain_id: null,
  });

  const customDomainActiveLink = await query.link.create({
    address: "custom-active",
    target: "https://example.com/custom-active",
    user_id: testUser.id,
    expire_in: utils.dateToUTC(oneHourLater),
    domain_id: customDomain.id,
  });

  const customDomainExpiredLink = await query.link.create({
    address: "custom-expired",
    target: "https://example.com/custom-expired",
    user_id: testUser.id,
    expire_in: utils.dateToUTC(oneHourAgo),
    domain_id: customDomain.id,
  });

  console.log("  ✓ 测试数据创建完成:");
  console.log(`    - 用户: test@example.com (id: ${testUser.id})`);
  console.log(`    - 自定义域名: ${customDomain.address} (id: ${customDomain.id})`);
  console.log(`    - 未过期短链: active-link -> ${nonExpiredLink.target}`);
  console.log(`    - 已过期短链(1小时前): expired-link -> ${expiredLink.target}`);
  console.log(`    - 刚过期短链(1秒前): just-expired -> ${justExpiredLink.target}`);
  console.log(`    - 无过期时间短链: no-expiry -> ${noExpiryLink.target}`);
  console.log(`    - 自定义域名未过期: custom-active -> ${customDomainActiveLink.target}`);
  console.log(`    - 自定义域名已过期: custom-expired -> ${customDomainExpiredLink.target}\n`);

  return {
    testUser,
    customDomain,
    nonExpiredLink,
    expiredLink,
    justExpiredLink,
    noExpiryLink,
    customDomainActiveLink,
    customDomainExpiredLink,
  };
}

function createMockReq(params) {
  return {
    path: params.path || `/${params.id}`,
    headers: {
      host: params.host || "localhost:3000",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
    params: { id: params.id },
    query: {},
    ip: "127.0.0.1",
    get: (header) => params.headers?.[header] || null,
    isHTML: false,
  };
}

function createMockRes() {
  const res = {
    redirected: false,
    redirectTarget: null,
    statusCode: 200,
    rendered: false,
    renderedView: null,
    renderedData: null,
    sentData: null,
    headers: {},
    visitCalled: false,
    visitData: null,

    redirect(target) {
      res.redirected = true;
      res.redirectTarget = target;
      return res;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    render(view, data) {
      res.rendered = true;
      res.renderedView = view;
      res.renderedData = data;
      return res;
    },
    send(data) {
      res.sentData = data;
      return res;
    },
    setHeader(name, value) {
      res.headers[name] = value;
      return res;
    },
    json(data) {
      res.sentData = data;
      return res;
    },
  };
  return res;
}

async function getVisitStats(linkId) {
  const visitsResult = await knex("visits").where("link_id", linkId).count("* as count").first();
  const linkResult = await knex("links").where("id", linkId).first();
  return {
    visitCount: parseInt(visitsResult.count),
    linkVisitCount: linkResult ? linkResult.visit_count || 0,
  };
}

async function testRedirectFunction(linkData, testName, expectedRedirect, shouldHaveNewVisits, isCustomDomain = false, domainData = null) {
  console.log(`  [测试] ${testName}`);
  console.log(`    短链地址: ${linkData.address}`);
  console.log(`    目标地址: ${linkData.target}`);
  console.log(`    过期时间: ${linkData.expire_in ? new Date(linkData.expire_in).toISOString() : "无过期时间"}`);
  console.log(`    当前时间: ${new Date().toISOString()}`);

  const isExpired = linkData.expire_in && utils.parseDatetime(linkData.expire_in) <= new Date();
  console.log(`    是否过期: ${isExpired ? "是" : "否"}`);

  const initialStats = await getVisitStats(linkData.id);
  console.log(`    初始 visits 表记录数: ${initialStats.visitCount}`);
  console.log(`    初始 links.visit_count: ${initialStats.linkVisitCount}`);

  const req = createMockReq({
    id: linkData.address,
    host: isCustomDomain ? domainData.address : "localhost:3000",
  });
  const res = createMockRes();

  const originalQueue = require("./server/queues");
  let visitCallData = null;
  
  const mockVisitAdd = async (data) => {
    visitCallData = data;
    await visitProcessor({ data });
  };

  originalQueue.visit.add = mockVisitAdd;

  const linksHandler = require("./server/handlers/links.handler");
  
  let testError = null;
  try {
    await linksHandler.redirect(req, res, () => {});

    console.log(`    实际跳转目标: ${res.redirectTarget || "无跳转"}`);
    console.log(`    预期跳转目标: ${expectedRedirect}`);
    console.log(`    queue.visit.add 被调用: ${visitCallData !== null ? "是" : "否"}`);

    const finalStats = await getVisitStats(linkData.id);
    const newVisits = finalStats.visitCount - initialStats.visitCount;
    const newLinkVisitCount = finalStats.linkVisitCount - initialStats.linkVisitCount;
    
    console.log(`    最终 visits 表记录数: ${finalStats.visitCount}`);
    console.log(`    最终 links.visit_count: ${finalStats.linkVisitCount}`);
    console.log(`    新增 visits 记录数: ${newVisits}`);
    console.log(`    新增 links.visit_count: ${newLinkVisitCount}`);

    const redirectedCorrectly = res.redirectTarget === expectedRedirect;
    
    let visitAssertionPassed = false;
    if (shouldHaveNewVisits) {
      visitAssertionPassed = newVisits > 0 && newLinkVisitCount > 0;
      console.log(`    断言: 新增 visit > 0 && 新增 visit_count > 0: ${visitAssertionPassed ? "✓ 通过" : "✗ 失败"}`);
    } else {
      visitAssertionPassed = newVisits === 0 && newLinkVisitCount === 0 && visitCallData === null;
      console.log(`    断言: 新增 visit = 0 && 新增 visit_count = 0 && queue.visit.add 未被调用: ${visitAssertionPassed ? "✓ 通过" : "✗ 失败"}`);
    }

    const passed = redirectedCorrectly && visitAssertionPassed;

    if (passed) {
      console.log(`    结果: ✓ 通过`);
    } else {
      console.log(`    结果: ✗ 失败`);
      if (!redirectedCorrectly) {
        console.log(`      - 跳转目标不正确`);
      }
      if (!visitAssertionPassed) {
        if (shouldHaveNewVisits) {
          console.log(`      - 未过期短链应该新增访问统计`);
        } else {
          console.log(`      - 过期短链不应该新增访问统计`);
          if (visitCallData !== null) {
            console.log(`      - 错误: queue.visit.add 被调用了`);
          }
        }
      }
    }
    console.log();

    return {
      passed,
      isExpired,
      redirectedCorrectly,
      visitAssertionPassed,
      newVisits,
      newLinkVisitCount,
      visitCalled: visitCallData,
      actualRedirect: res.redirectTarget,
      expectedRedirect,
      shouldHaveNewVisits,
    };
  } catch (error) {
    testError = error;
    console.log(`    错误: ${error.message}`);
    console.log(`    结果: ✗ 失败\n`);
    return { passed: false, error: error.message };
  }
}

async function runTests(testData) {
  console.log("[步骤 4] 运行测试...\n");

  const results = [];

  console.log("=== 测试1: 未过期短链 ===");
  console.log("  预期: 跳转到目标地址，新增 visit 数量 > 0\n");
  results.push(
    await testRedirectFunction(
      testData.nonExpiredLink,
      "未过期短链应正常跳转并记录统计",
      testData.nonExpiredLink.target,
      true
    )
  );

  console.log("=== 测试2: 已过期短链(1小时前) ===");
  console.log("  预期: 重定向到 /404，新增 visit 数量 = 0\n");
  results.push(
    await testRedirectFunction(
      testData.expiredLink,
      "已过期短链应重定向到404且不记录统计",
      "/404",
      false
    )
  );

  console.log("=== 测试3: 刚过期短链(1秒前) ===");
  console.log("  预期: 重定向到 /404，新增 visit 数量 = 0\n");
  results.push(
    await testRedirectFunction(
      testData.justExpiredLink,
      "刚过期短链应重定向到404且不记录统计",
      "/404",
      false
    )
  );

  console.log("=== 测试4: 无过期时间短链 ===");
  console.log("  预期: 跳转到目标地址，新增 visit 数量 > 0\n");
  results.push(
    await testRedirectFunction(
      testData.noExpiryLink,
      "无过期时间短链应正常跳转并记录统计",
      testData.noExpiryLink.target,
      true
    )
  );

  console.log("=== 测试5: 自定义域名下的未过期短链 ===");
  console.log("  预期: 跳转到目标地址，新增 visit 数量 > 0\n");
  results.push(
    await testRedirectFunction(
      testData.customDomainActiveLink,
      "自定义域名未过期短链应正常跳转并记录统计",
      testData.customDomainActiveLink.target,
      true,
      true,
      testData.customDomain
    )
  );

  console.log("=== 测试6: 自定义域名下的过期短链 ===");
  console.log("  预期: 重定向到域名首页，新增 visit 数量 = 0\n");
  results.push(
    await testRedirectFunction(
      testData.customDomainExpiredLink,
      "自定义域名过期短链应重定向到域名首页且不记录统计",
      testData.customDomain.homepage,
      false,
      true,
      testData.customDomain
    )
  );

  return results;
}

function printSummary(results) {
  console.log("=".repeat(60));
  console.log("[步骤 5] 测试结果汇总");
  console.log("=".repeat(60));

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;

  const testNames = [
    "测试1: 未过期短链: 跳转目标 + 新增 visit > 0",
    "测试2: 已过期短链(1小时前): 重定向404 + 新增 visit = 0",
    "测试3: 刚过期短链(1秒前): 重定向404 + 新增 visit = 0",
    "测试4: 无过期时间短链: 跳转目标 + 新增 visit > 0",
    "测试5: 自定义域名未过期短链: 跳转目标 + 新增 visit > 0",
    "测试6: 自定义域名过期短链: 重定向域名首页 + 新增 visit = 0",
  ];

  results.forEach((result, index) => {
    const status = result.passed ? "✓ 通过" : "✗ 失败";
    console.log(`  ${testNames[index]}: ${status}`);
    if (!result.passed) {
      if (result.error) {
        console.log(`    错误: ${result.error}`);
      } else {
        console.log(`    实际跳转: ${result.actualRedirect}`);
        console.log(`    预期跳转: ${result.expectedRedirect}`);
        console.log(`    是否过期: ${result.isExpired ? "是" : "否"}`);
        console.log(`    新增 visits: ${result.newVisits}`);
        console.log(`    新增 visit_count: ${result.newLinkVisitCount}`);
        console.log(`    跳转断言: ${result.redirectedCorrectly ? "通过" : "失败"}`);
        console.log(`    统计断言: ${result.visitAssertionPassed ? "通过" : "失败"}`);
      }
    }
  });

  console.log();
  console.log(`总计: ${passed} 通过, ${failed} 失败`);
  console.log();

  if (failed === 0) {
    console.log("✓ 所有测试通过！过期短链访问逻辑修复成功。");
    console.log("  ✓ 过期短链不会跳转到目标地址");
    console.log("  ✓ 过期短链不会新增 visit 统计");
    console.log("  ✓ 过期短链不会调用 queue.visit.add()");
    console.log("  ✓ 未过期短链正常跳转并记录统计");
    console.log("  ✓ 自定义域名下过期短链走域名首页或 404");
  } else {
    console.log("✗ 部分测试失败，请检查修复逻辑。");
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log("过期短链访问逻辑验证脚本");
  console.log("=".repeat(60));
  console.log(`当前时间: ${new Date().toISOString()}`);
  console.log();

  try {
    await runMigrations();
    await cleanupTestData();
    const testData = await createTestData();
    const results = await runTests(testData);
    printSummary(results);

    await knex.destroy();

    process.exit(results.every((r) => r.passed) ? 0 : 1);
  } catch (error) {
    console.error("\n[错误] 验证过程中发生错误:");
    console.error(error);
    await knex.destroy().catch(() => {});
    process.exit(1);
  }
}

main();
