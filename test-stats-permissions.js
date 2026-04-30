const { spawn, execSync } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

process.env.NODE_ENV = 'test';
process.env.PORT = '3000';
process.env.SITE_NAME = 'Kutt Test';
process.env.DEFAULT_DOMAIN = 'localhost:3000';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-testing-purposes-only';
process.env.DB_CLIENT = 'better-sqlite3';
process.env.DB_FILENAME = 'db/test_data';
process.env.LINK_LENGTH = '6';
process.env.LINK_CUSTOM_ALPHABET = 'abcdefghkmnpqrstuvwxyzABCDEFGHKLMNPQRSTUVWXYZ23456789';
process.env.TRUST_PROXY = 'true';
process.env.REDIS_ENABLED = 'false';
process.env.DISALLOW_REGISTRATION = 'false';
process.env.DISALLOW_LOGIN_FORM = 'false';
process.env.DISALLOW_ANONYMOUS_LINKS = 'false';
process.env.MAIL_ENABLED = 'false';
process.env.ENABLE_RATE_LIMIT = 'false';

const knex = require('./server/knex');
const query = require('./server/queries');
const utils = require('./server/utils');
const { ROLES } = require('./server/consts');
const bcrypt = require('bcryptjs');

const TEST_PASSWORD = 'TestPass123!';

async function httpRequest(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: 'localhost',
      port: 3000,
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {
          json = { raw: data };
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: json,
          rawBody: data
        });
      });
    });
    req.on('error', reject);
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function initDatabase() {
  console.log('=== Initializing Database ===');
  
  try {
    const dbPath = path.join(__dirname, process.env.DB_FILENAME);
    if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      console.log('  - Removed existing test database');
    }
  } catch (e) {
    console.log('  - No existing database to remove');
  }

  console.log('  - Running migrations...');
  execSync('npx knex migrate:latest', { 
    stdio: 'inherit',
    cwd: __dirname,
    env: process.env
  });
  
  console.log('  - Database initialized');
}

async function createUsers() {
  console.log('\n=== Creating Test Users ===');
  
  const salt = await bcrypt.genSalt(12);
  const hashedPassword = await bcrypt.hash(TEST_PASSWORD, salt);

  console.log('  - Creating Admin user...');
  const admin = await query.user.create({
    email: 'admin@test.com',
    password: hashedPassword,
    role: ROLES.ADMIN,
    verified: true,
    banned: false,
  });
  console.log(`    - Admin created: id=${admin.id}, email=${admin.email}, role=${admin.role}`);

  console.log('  - Creating User A...');
  const userA = await query.user.create({
    email: 'userA@test.com',
    password: hashedPassword,
    role: ROLES.USER,
    verified: true,
    banned: false,
  });
  console.log(`    - User A created: id=${userA.id}, email=${userA.email}, role=${userA.role}`);

  console.log('  - Creating User B...');
  const userB = await query.user.create({
    email: 'userB@test.com',
    password: hashedPassword,
    role: ROLES.USER,
    verified: true,
    banned: false,
  });
  console.log(`    - User B created: id=${userB.id}, email=${userB.email}, role=${userB.role}`);

  const adminToken = utils.signToken(admin);
  const userAToken = utils.signToken(userA);
  const userBToken = utils.signToken(userB);
  
  console.log(`    - Admin token generated`);
  console.log(`    - User A token generated`);
  console.log(`    - User B token generated`);

  return { admin, userA, userB, adminToken, userAToken, userBToken };
}

async function createTestLinks(users) {
  console.log('\n=== Creating Test Links ===');

  console.log('  - Creating link for User A...');
  const linkA = await query.link.create({
    address: 'link-a',
    target: 'https://example.com/user-a',
    user_id: users.userA.id,
  });
  console.log(`    - Link A created: id=${linkA.id}, uuid=${linkA.uuid}, address=${linkA.address}, user_id=${linkA.user_id}`);

  console.log('  - Creating link for User B...');
  const linkB = await query.link.create({
    address: 'link-b',
    target: 'https://example.com/user-b',
    user_id: users.userB.id,
  });
  console.log(`    - Link B created: id=${linkB.id}, uuid=${linkB.uuid}, address=${linkB.address}, user_id=${linkB.user_id}`);

  console.log('  - Creating visit data for Link A...');
  const now = new Date();
  await knex('visits').insert({
    link_id: linkA.id,
    user_id: users.userA.id,
    total: 5,
    br_chrome: 3,
    br_firefox: 2,
    os_windows: 3,
    os_macos: 2,
    countries: JSON.stringify({ US: 3, CN: 2 }),
    referrers: JSON.stringify({ google: 3, direct: 2 }),
    created_at: utils.dateToUTC(now),
    updated_at: utils.dateToUTC(now),
  });
  console.log('    - Visit data created for Link A');

  console.log('  - Creating visit data for Link B...');
  await knex('visits').insert({
    link_id: linkB.id,
    user_id: users.userB.id,
    total: 10,
    br_chrome: 5,
    br_safari: 3,
    br_edge: 2,
    os_ios: 5,
    os_android: 3,
    os_windows: 2,
    countries: JSON.stringify({ US: 5, JP: 3, UK: 2 }),
    referrers: JSON.stringify({ twitter: 5, direct: 3, facebook: 2 }),
    created_at: utils.dateToUTC(now),
    updated_at: utils.dateToUTC(now),
  });
  console.log('    - Visit data created for Link B');

  return { linkA, linkB };
}

async function waitForServer() {
  console.log('\n=== Waiting for Server ===');
  for (let i = 0; i < 30; i++) {
    try {
      await httpRequest({ path: '/api/health', method: 'GET' });
      console.log('  - Server is ready');
      return true;
    } catch (e) {
      process.stdout.write('.');
      await new Promise(r => setTimeout(r, 500));
    }
  }
  console.log('  - Server did not start in time');
  return false;
}

async function runTests(users, links) {
  console.log('\n' + '='.repeat(60));
  console.log('=== Running API Tests ===');
  console.log('='.repeat(60));

  const invalidUuid = '00000000-0000-0000-0000-000000000000';

  const results = [];

  console.log('\n--- Test 1: User A accessing own link stats ---');
  console.log(`    Request: GET /api/links/${links.linkA.uuid}/stats`);
  console.log(`    User: User A (id=${users.userA.id}), Link belongs to: User A (id=${users.userA.id})`);
  console.log(`    Expected: 200 OK with stats data`);
  const test1 = await httpRequest({
    path: `/api/links/${links.linkA.uuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.userAToken}` }
  });
  console.log(`    Actual: Status=${test1.statusCode}`);
  if (test1.statusCode === 200) {
    console.log(`    Response contains stats: ${!!test1.body.lastDay}`);
    console.log(`    Response contains link info: ${!!test1.body.id}`);
    if (test1.body.lastDay && test1.body.lastDay.stats) {
      console.log(`    Stats include: browser=${!!test1.body.lastDay.stats.browser}, os=${!!test1.body.lastDay.stats.os}, country=${!!test1.body.lastDay.stats.country}, referrer=${!!test1.body.lastDay.stats.referrer}`);
    }
  } else {
    console.log(`    Error: ${JSON.stringify(test1.body)}`);
  }
  results.push({
    test: 'User A accessing own link stats',
    expected: '200 OK with stats data',
    actual: `Status ${test1.statusCode}`,
    passed: test1.statusCode === 200 && !!test1.body.lastDay
  });

  console.log('\n--- Test 2: User A accessing User B\'s link stats ---');
  console.log(`    Request: GET /api/links/${links.linkB.uuid}/stats`);
  console.log(`    User: User A (id=${users.userA.id}), Link belongs to: User B (id=${users.userB.id})`);
  console.log(`    Expected: 403 Forbidden with clear error message, NO stats data`);
  const test2 = await httpRequest({
    path: `/api/links/${links.linkB.uuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.userAToken}` }
  });
  console.log(`    Actual: Status=${test2.statusCode}`);
  console.log(`    Error message: ${test2.body.error || test1.rawBody}`);
  console.log(`    Contains sensitive data (browser/os/country/referrer): ${!!test2.body.lastDay || !!test2.body.browser || !!test2.body.country}`);
  results.push({
    test: 'User A accessing User B\'s link stats',
    expected: '403 Forbidden, clear error, NO stats',
    actual: `Status ${test2.statusCode}, Error: ${test2.body.error || 'none'}`,
    passed: test2.statusCode === 403 && !test2.body.lastDay && !test2.body.browser
  });

  console.log('\n--- Test 3: Admin accessing User A\'s link stats ---');
  console.log(`    Request: GET /api/links/${links.linkA.uuid}/stats`);
  console.log(`    User: Admin (role=ADMIN), Link belongs to: User A (id=${users.userA.id})`);
  console.log(`    Expected: 200 OK with stats data`);
  const test3 = await httpRequest({
    path: `/api/links/${links.linkA.uuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.adminToken}` }
  });
  console.log(`    Actual: Status=${test3.statusCode}`);
  if (test3.statusCode === 200) {
    console.log(`    Response contains stats: ${!!test3.body.lastDay}`);
  } else {
    console.log(`    Error: ${JSON.stringify(test3.body)}`);
  }
  results.push({
    test: 'Admin accessing User A\'s link stats',
    expected: '200 OK with stats data',
    actual: `Status ${test3.statusCode}`,
    passed: test3.statusCode === 200 && !!test3.body.lastDay
  });

  console.log('\n--- Test 4: Admin accessing User B\'s link stats ---');
  console.log(`    Request: GET /api/links/${links.linkB.uuid}/stats`);
  console.log(`    User: Admin (role=ADMIN), Link belongs to: User B (id=${users.userB.id})`);
  console.log(`    Expected: 200 OK with stats data`);
  const test4 = await httpRequest({
    path: `/api/links/${links.linkB.uuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.adminToken}` }
  });
  console.log(`    Actual: Status=${test4.statusCode}`);
  if (test4.statusCode === 200) {
    console.log(`    Response contains stats: ${!!test4.body.lastDay}`);
  } else {
    console.log(`    Error: ${JSON.stringify(test4.body)}`);
  }
  results.push({
    test: 'Admin accessing User B\'s link stats',
    expected: '200 OK with stats data',
    actual: `Status ${test4.statusCode}`,
    passed: test4.statusCode === 200 && !!test4.body.lastDay
  });

  console.log('\n--- Test 5: User A accessing non-existent link stats ---');
  console.log(`    Request: GET /api/links/${invalidUuid}/stats`);
  console.log(`    User: User A (id=${users.userA.id})`);
  console.log(`    Expected: 404 Not Found with clear error message, NO stats data`);
  const test5 = await httpRequest({
    path: `/api/links/${invalidUuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.userAToken}` }
  });
  console.log(`    Actual: Status=${test5.statusCode}`);
  console.log(`    Error message: ${test5.body.error || test5.rawBody}`);
  console.log(`    Contains sensitive data (browser/os/country/referrer): ${!!test5.body.lastDay || !!test5.body.browser || !!test5.body.country}`);
  results.push({
    test: 'User A accessing non-existent link stats',
    expected: '404 Not Found, clear error, NO stats',
    actual: `Status ${test5.statusCode}, Error: ${test5.body.error || 'none'}`,
    passed: test5.statusCode === 404 && !test5.body.lastDay
  });

  console.log('\n--- Test 6: Admin accessing non-existent link stats ---');
  console.log(`    Request: GET /api/links/${invalidUuid}/stats`);
  console.log(`    User: Admin (role=ADMIN)`);
  console.log(`    Expected: 404 Not Found with clear error message, NO stats data`);
  const test6 = await httpRequest({
    path: `/api/links/${invalidUuid}/stats`,
    method: 'GET',
    headers: { 'Authorization': `Bearer ${users.adminToken}` }
  });
  console.log(`    Actual: Status=${test6.statusCode}`);
  console.log(`    Error message: ${test6.body.error || test6.rawBody}`);
  console.log(`    Contains sensitive data (browser/os/country/referrer): ${!!test6.body.lastDay || !!test6.body.browser || !!test6.body.country}`);
  results.push({
    test: 'Admin accessing non-existent link stats',
    expected: '404 Not Found, clear error, NO stats',
    actual: `Status ${test6.statusCode}, Error: ${test6.body.error || 'none'}`,
    passed: test6.statusCode === 404 && !test6.body.lastDay
  });

  console.log('\n' + '='.repeat(60));
  console.log('=== Test Summary ===');
  console.log('='.repeat(60));
  
  const passed = results.filter(r => r.passed).length;
  const total = results.length;
  
  console.log(`\nTotal Tests: ${total}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${total - passed}`);
  
  console.log('\n--- Detailed Results ---');
  results.forEach((r, i) => {
    const status = r.passed ? '✓ PASS' : '✗ FAIL';
    console.log(`\n${i + 1}. ${r.test}`);
    console.log(`   ${status}`);
    console.log(`   Expected: ${r.expected}`);
    console.log(`   Actual: ${r.actual}`);
  });

  console.log('\n' + '='.repeat(60));
  if (passed === total) {
    console.log('=== ALL TESTS PASSED ===');
  } else {
    console.log('=== SOME TESTS FAILED ===');
  }
  console.log('='.repeat(60));

  return results;
}

async function main() {
  try {
    console.log('\n' + '='.repeat(60));
    console.log('=== Short Link Stats Permission Tests ===');
    console.log('='.repeat(60));

    await initDatabase();

    const users = await createUsers();

    const links = await createTestLinks(users);

    console.log('\n=== Test Data Summary ===');
    console.log(`  - Admin: id=${users.admin.id}, email=${users.admin.email}, role=${users.admin.role}`);
    console.log(`  - User A: id=${users.userA.id}, email=${users.userA.email}, role=${users.userA.role}`);
    console.log(`  - User B: id=${users.userB.id}, email=${users.userB.email}, role=${users.userB.role}`);
    console.log(`  - Link A: uuid=${links.linkA.uuid}, address=${links.linkA.address}, owner=User A (id=${links.linkA.user_id})`);
    console.log(`  - Link B: uuid=${links.linkB.uuid}, address=${links.linkB.address}, owner=User B (id=${links.linkB.user_id})`);

    console.log('\n=== Starting Server ===');
    const serverProcess = spawn('node', ['server/server.js'], {
      cwd: __dirname,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverOutput = '';
    serverProcess.stdout.on('data', (data) => {
      serverOutput += data.toString();
    });
    serverProcess.stderr.on('data', (data) => {
      serverOutput += data.toString();
    });

    const serverReady = await waitForServer();
    
    if (!serverReady) {
      console.log('\n=== Server Output ===');
      console.log(serverOutput);
      throw new Error('Server did not start');
    }

    await runTests(users, links);

    console.log('\n=== Stopping Server ===');
    serverProcess.kill();

    console.log('\n=== Cleanup ===');
    try {
      const dbPath = path.join(__dirname, process.env.DB_FILENAME);
      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
        console.log('  - Test database removed');
      }
    } catch (e) {
      console.log('  - Could not remove test database:', e.message);
    }

    console.log('\n=== Test Complete ===');

  } catch (error) {
    console.error('\n=== Error ===');
    console.error(error);
    console.error(error.stack);
    process.exit(1);
  }
}

main();
