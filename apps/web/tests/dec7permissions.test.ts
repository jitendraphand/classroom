/**
 * Dec 7: Chrome is the recommended browser. On iPhone/iPad, Chrome's blocked
 * steps lead with Settings → Chrome (not Safari's "aA" menu).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMediaIssue, detectPermissionBrowser, permissionDeniedHint } from '../src/lib/permissions';

const ipadChrome = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1';
const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const iphoneEdge = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/126.0 Mobile/15E148 Safari/605.1.15';

describe('iPhone / iPad Chrome', () => {
  it('detects Chrome and Edge on iOS separately from Safari', () => {
    assert.equal(detectPermissionBrowser(ipadChrome), 'ios-chrome');
    assert.equal(detectPermissionBrowser(iphoneEdge), 'ios-chrome');
    assert.equal(detectPermissionBrowser(iphoneSafari), 'ios-safari');
  });

  it("leads with Settings → Chrome, not Safari's aA menu", () => {
    const h = permissionDeniedHint('camera', 'ios-chrome');
    assert.match(h, /^Open the Settings app → Chrome/);
    assert.doesNotMatch(h, /aA|Website Settings|Safari/);
    assert.match(permissionDeniedHint('microphone', 'ios-safari'), /aA/);
  });

  it('a blocked camera in iPad Chrome gets the Chrome steps', () => {
    const err = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    const issue = buildMediaIssue({ media: 'camera', err, permState: 'denied', ua: ipadChrome, maxTouchPoints: 5 });
    assert.equal(issue.title, 'Camera is blocked');
    assert.match(issue.hint, /Settings app → Chrome/);
  });
});
