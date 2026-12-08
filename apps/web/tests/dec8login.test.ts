import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inAppBrowserName, loginErrorMessage, oldBrowserReason } from '../src/lib/loginClient';

test('wrong password: autofill hint; attempts warning only near the lock', () => {
  const m = loginErrorMessage({ status: 401, data: { attemptsLeft: 6 } });
  assert.match(m, /type it yourself/);
  assert.doesNotMatch(m, /left before/);
  assert.match(loginErrorMessage({ status: 401, data: { attemptsLeft: 2 } }), /2 attempts left before sign-in is paused/);
  assert.match(loginErrorMessage({ status: 401, data: { attemptsLeft: 1 } }), /1 attempt left/);
  assert.match(loginErrorMessage({ status: 401, data: { attemptsLeft: 0 } }), /wait 15 minutes/);
});

test('lock, disabled account and server errors keep their own text', () => {
  assert.equal(loginErrorMessage({ status: 429, data: { error: 'Too many failed sign-in attempts. Try again in 9 minute(s).' } }), 'Too many failed sign-in attempts. Try again in 9 minute(s).');
  assert.match(loginErrorMessage({ status: 403, data: { error: 'This account is disabled.' } }), /disabled/);
  assert.match(loginErrorMessage({ status: 502, data: {} }), /server had a problem/);
});

test('in-app browsers are recognised; normal browsers are not', () => {
  const wa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/24.6.77';
  const ig = 'Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A; wv) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 Instagram 330.0';
  const gmail = 'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36';
  const chrome = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36';
  const safari = 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  assert.equal(inAppBrowserName(wa), 'WhatsApp');
  assert.equal(inAppBrowserName(ig), 'Instagram');
  assert.equal(inAppBrowserName(gmail), 'an app');
  assert.equal(inAppBrowserName(chrome), null);
  assert.equal(inAppBrowserName(safari), null);
});

test('old iOS / Chrome / IE are named; current ones are not', () => {
  assert.match(oldBrowserReason('Mozilla/5.0 (iPad; CPU OS 12_5_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148') ?? '', /iOS 12/);
  assert.match(oldBrowserReason('Mozilla/5.0 (Linux; Android 7.0) AppleWebKit/537.36 Chrome/83.0.4103.106 Mobile Safari/537.36') ?? '', /version 83/);
  assert.match(oldBrowserReason('Mozilla/5.0 (Windows NT 10.0; Trident/7.0; rv:11.0) like Gecko') ?? '', /Internet Explorer/);
  assert.equal(oldBrowserReason('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1'), null);
  assert.equal(oldBrowserReason('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'), null);
});
