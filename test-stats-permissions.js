const { spawn, execSync } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

process.env.NODE_ENV = 'test';
process.env.PORT = '3000';
process.env.SITE_NAME = 'Kutt Test';
process.env.DEFAULT_DOMAIN = 'localhost:3000';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-testing-purposes-only-123456';
process.env.DB_CLIENT = 'better-sqlite3';
process.env.DB_FILENAME = 'db/test_data_' + Date.now();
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

const SENSITIVE_FIELDS = [
  'lastDay', 'lastWeek', 'lastMonth', 'lastYear',
  'stats', 'browser', 'os', 'country', 'referrer',
  'ip', 'visits', 'views', 'total', 'br_chrome', 'br_firefox', 
  'br_safari', 'br_edge', 'br_ie', 'br_opera', 'br_other',
  'os_windows', 'os_macos', 'os_linux', 'os_android', 'os_ios', 'os_other'
];

function containsSensitiveData(obj) {
  if (!obj || typeof obj !== 'object') return false;
  
  for (const key of SENSITIVE_FIELDS) {
    if (obj[key] !== undefined) return true;
  }
  
  for (const value of Object.values(obj)) {
    if (typeof value === 'object' && containsSensitiveData(value)) return true;
  }
  
  return false;
}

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
  
  console.log(`    - Tokens generated for all users`);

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
  console.log(`    - Link A: id=${linkA.id}, uuid=${linkA.uuid}, address=${linkA.address}, user_id=${linkA.user_id}`);

  console.log('  - Creating link for User B...');
  const linkB = await query.link.create({
    address: 'link-b',
    target: 'https://example.com/user-b',
    user_id: users.userB.id,
  });
  console.log(`    - Link B: id=${linkB.id}, uuid=${linkB.uuid}, address=${linkB.address}, user_id=${linkB.user_id}`);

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

async function runTest(testConfig, users, links) {
  const { name, description, path, token, expectedStatus, expectedError, shouldHaveSensitiveData } = testConfig;
  
  console.log(`\n--- ${name} ---`);
  console.log(`    Description: ${description}`);
  console.log(`    Request: GET ${path}`);
  console.log(`    Expected Status: ${expectedStatus}`);
  if (expectedError) {
    console.log(`    Expected Error: ${expectedError}`);
  }
  console.log(`    Expected to have sensitive data: ${shouldHaveSensitiveData}`);
  
  const response = await httpRequest({
    path: path,
    method: 'GET',
    headers: token ? { 'Authorization': `Bearer ${token}` } : {}
  });
  
  console.log(`    Actual Status: ${response.statusCode}`);
  console.log(`    Response Body: ${JSON.stringify(response.body).substring(0, 500)}`);
  
  const hasSensitive = containsSensitiveData(response.body);
  console.log(`    Response contains sensitive data: ${hasSensitive}`);
  
  const passed = 
    response.statusCode === expectedStatus &&
    (shouldHaveSensitiveData ? hasSensitive : !hasSensitive) &&
    (expectedError ? (response.body.error === expectedError) : true);
  
  console.log(`    Test Result: ${passed ? '✓ PASS' : '✗ FAIL'}`);
  
  return {
    ...testConfig,
    actualStatus: response.statusCode,
    actualBody: response.body,
    hasSensitiveData: hasSensitive,
    passed
  };
}

async function runTests(users, links) {
  console.log('\n' + '='.repeat(70));
  console.log('=== Running API Tests ===');
  console.log('='.repeat(70));
  
  console.log('\n=== Test Data ===');
  console.log(`  - Admin: id=${users.admin.id}, uuid access only`);
  console.log(`  - User A: id=${users.userA.id}`);
  console.log(`  - User B: id=${users.userB.id}`);
  console.log(`  - Link A: internal id=${links.linkA.id}, uuid=${links.linkA.uuid}, address=${links.linkA.address}, owner=User A`);
  console.log(`  - Link B: internal id=${links.linkB.id}, uuid=${links.linkB.uuid}, address=${links.linkB.address}, owner=User B`);

  const invalidUuid = '00000000-0000-0000-0000-000000000000';

  const testConfigs = [
    {
      name: 'Test 1: User A accessing own link stats (via uuid)',
      description: 'User A requests stats for Link A (their own link) using uuid',
      path: `/api/links/${links.linkA.uuid}/stats`,
      token: users.userAToken,
      expectedStatus: 200,
      shouldHaveSensitiveData: true
    },
    {
      name: 'Test 2: User A accessing User B\'s link stats (via uuid)',
      description: 'User A requests stats for Link B (User B\'s link) using uuid - should be 403',
      path: `/api/links/${links.linkB.uuid}/stats`,
      token: users.userAToken,
      expectedStatus: 403,
      expectedError: 'You are not authorized to access this link\'s statistics.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 3: User A accessing User B\'s link stats (via internal link id)',
      description: 'User A attempts to use internal link id (number) instead of uuid - should fail validation or 404/403',
      path: `/api/links/${links.linkB.id}/stats`,
      token: users.userAToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 4: User A accessing User B\'s link stats (via short address)',
      description: 'User A attempts to use short address instead of uuid - should fail validation',
      path: `/api/links/${links.linkB.address}/stats`,
      token: users.userAToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 5: Admin accessing User A\'s link stats (via uuid)',
      description: 'Admin requests stats for Link A (User A\'s link) using uuid - should succeed',
      path: `/api/links/${links.linkA.uuid}/stats`,
      token: users.adminToken,
      expectedStatus: 200,
      shouldHaveSensitiveData: true
    },
    {
      name: 'Test 6: Admin accessing User B\'s link stats (via uuid)',
      description: 'Admin requests stats for Link B (User B\'s link) using uuid - should succeed',
      path: `/api/links/${links.linkB.uuid}/stats`,
      token: users.adminToken,
      expectedStatus: 200,
      shouldHaveSensitiveData: true
    },
    {
      name: 'Test 7: Admin accessing stats via internal link id',
      description: 'Admin attempts to use internal link id - should fail validation',
      path: `/api/links/${links.linkA.id}/stats`,
      token: users.adminToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 8: Admin accessing stats via short address',
      description: 'Admin attempts to use short address - should fail validation',
      path: `/api/links/${links.linkA.address}/stats`,
      token: users.adminToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 9: User A accessing non-existent link stats (invalid uuid)',
      description: 'User A requests stats for non-existent uuid - should be 404',
      path: `/api/links/${invalidUuid}/stats`,
      token: users.userAToken,
      expectedStatus: 404,
      expectedError: 'Link could not be found.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 10: Admin accessing non-existent link stats (invalid uuid)',
      description: 'Admin requests stats for non-existent uuid - should be 404',
      path: `/api/links/${invalidUuid}/stats`,
      token: users.adminToken,
      expectedStatus: 404,
      expectedError: 'Link could not be found.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 11: User A accessing stats with malformed id (too short)',
      description: 'User A uses a short id instead of 36-char uuid - should fail validation',
      path: `/api/links/123/stats`,
      token: users.userAToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    },
    {
      name: 'Test 12: User A accessing stats with malformed id (random string)',
      description: 'User A uses random string instead of uuid - should fail validation',
      path: `/api/links/not-a-uuid/stats`,
      token: users.userAToken,
      expectedStatus: 400,
      expectedError: 'ID is invalid.',
      shouldHaveSensitiveData: false
    }
  ];

  const results = [];
  for (const config of testConfigs) {
    const result = await runTest(config, users, links);
    results.push(result);
  }

  console.log('\n' + '='.repeat(70));
  console.log('=== Test Summary ===');
  console.log('='.repeat(70));
  
  const passed = results.filter(r => r.passed).length;
  const total = results.length;
  
  console.log(`\nTotal Tests: ${total}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${total - passed}`);
  
  console.log('\n--- Sensitive Fields Checked ---');
  console.log(`  The following fields are considered sensitive and should NOT appear`);
  console.log(`  in error responses (403, 404, 400):`);
  console.log(`  - ${SENSITIVE_FIELDS.slice(0, 8).join(', ')}`);
  console.log(`  - ${SENSITIVE_FIELDS.slice(8).join(', ')}`);
  
  console.log('\n--- Detailed Results ---');
  results.forEach((r, i) => {
    const status = r.passed ? '✓ PASS' : '✗ FAIL';
    console.log(`\n${i + 1}. ${r.name}`);
    console.log(`   ${status}`);
    console.log(`   Description: ${r.description}`);
    console.log(`   Expected: Status=${r.expectedStatus}, Sensitive Data=${r.shouldHaveSensitiveData}`);
    console.log(`   Actual:   Status=${r.actualStatus}, Sensitive Data=${r.hasSensitiveData}`);
    if (!r.passed) {
      console.log(`   Response: ${JSON.stringify(r.actualBody).substring(0, 300)}`);
    }
  });

  console.log('\n' + '='.repeat(70));
  if (passed === total) {
    console.log('=== ALL TESTS PASSED ===');
  } else {
    console.log('=== SOME TESTS FAILED ===');
  }
  console.log('='.repeat(70));

  return results;
}

async function main() {
  let serverProcess = null;
  let serverOutput = '';
  
  try {
    console.log('\n' + '='.repeat(70));
    console.log('=== Short Link Stats Permission Tests ===');
    console.log('='.repeat(70));

    await initDatabase();

    const users = await createUsers();

    const links = await createTestLinks(users);

    console.log('\n=== Starting Server ===');
    serverProcess = spawn('node', ['server/server.js'], {
      cwd: __dirname,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    serverProcess.stdout.on('data', (data) => {
      const msg = data.toString();
      serverOutput += msg;
      console.log('[Server]', msg.trim());
    });
    serverProcess.stderr.on('data', (data) => {
      const msg = data.toString();
      serverOutput += msg;
      console.error('[Server Error]', msg.trim());
    });
    serverProcess.on('error', (err) => {
      console.error('[Server Process Error]', err);
    });

    const serverReady = await waitForServer();
    
    if (!serverReady) {
      console.log('\n=== Server Output ===');
      console.log(serverOutput);
      throw new Error('Server did not start in time');
    }

    const results = await runTests(users, links);

    console.log('\n=== Stopping Server ===');
    if (serverProcess) {
      serverProcess.kill();
    }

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
    
    const allPassed = results.every(r => r.passed);
    if (!allPassed) {
      process.exit(1);
    }

  } catch (error) {
    console.error('\n=== Error ===');
    console.error(error.message);
    console.error(error.stack);
    
    if (serverProcess) {
      try { serverProcess.kill(); } catch(e) {}
    }
    
    try {
      const dbPath = path.join(__dirname, process.env.DB_FILENAME);
      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
      }
    } catch (e) {}
    
    process.exit(1);
  }
}

main();
