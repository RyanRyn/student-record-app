'use strict';

/**
 * Reads details about the EC2 instance serving the request using the
 * Instance Metadata Service v2 (token-based, IMDSv2). The footer and the
 * System page display the instance ID and Availability Zone, which makes it
 * easy to demonstrate that the Application Load Balancer spreads requests
 * across instances in different Availability Zones.
 */
const IMDS = 'http://169.254.169.254/latest';
const TIMEOUT_MS = 1000;

const info = {
  instanceId: 'local-dev',
  az: 'local',
  region: null,
  instanceType: 'n/a',
  privateIp: 'n/a',
  source: 'local',
};

async function load() {
  try {
    const tokenRes = await fetch(`${IMDS}/api/token`, {
      method: 'PUT',
      headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '21600' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!tokenRes.ok) throw new Error(`IMDS token request returned ${tokenRes.status}`);
    const token = await tokenRes.text();

    const get = async (path) => {
      const res = await fetch(`${IMDS}/meta-data/${path}`, {
        headers: { 'X-aws-ec2-metadata-token': token },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`IMDS ${path} returned ${res.status}`);
      return (await res.text()).trim();
    };

    const [instanceId, az, instanceType, privateIp, region] = await Promise.all([
      get('instance-id'),
      get('placement/availability-zone'),
      get('instance-type'),
      get('local-ipv4'),
      get('placement/region'),
    ]);
    Object.assign(info, { instanceId, az, instanceType, privateIp, region, source: 'ec2' });
  } catch (err) {
    // Not running on EC2 (e.g. a developer laptop) - keep the local defaults.
  }
  return info;
}

module.exports = { info, load };
