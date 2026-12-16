import { describe, it, expect } from 'vitest'
import { AGENT_CERT_TEMPLATES, defaultRevealPaths } from '../agent-cert-templates'
import { defaultRevealFor } from '../default-reveal'

const legacyVerified = { credentialSubject: { verifiedAiBirthcert: { agentName: 'a' } } }
const legacyBasic = { credentialSubject: { aiBirthcert: { agentUsername: 'u' } } }
const agentCertVerified = { credentialSubject: { verifiedAgentCert: { agentName: 'a' } } }

describe('the standard set create_verification_qr reveals', () => {
  // the set follows the credential's claim root, not the network (mainnet Agent Cert mirrors testnet's).
  describe('for an Agent Cert credential, on either network', () => {
    it('is agentName, evidenceProvider and ownerVerified for the Verified Agent Cert', () => {
      const expected = ['verifiedAgentCert.agentName', 'verifiedAgentCert.evidenceProvider', 'verifiedAgentCert.ownerVerified']
      expect(defaultRevealFor('verified', agentCertVerified)).toEqual(expected)
      expect(defaultRevealFor('verified')).toEqual(expected)
    })

    it('is the agent name alone for the Basic Agent Cert', () => {
      expect(defaultRevealFor('basic')).toEqual(['basicAgentCert.agentName'])
    })
  })

  describe('for a legacy AI Birthcert credential (its own root)', () => {
    it('is agentName, evidenceProvider and ownerVerified for the Verified AI Birthcert', () => {
      expect(defaultRevealFor('verified', legacyVerified)).toEqual([
        'verifiedAiBirthcert.agentName',
        'verifiedAiBirthcert.evidenceProvider',
        'verifiedAiBirthcert.ownerVerified',
      ])
    })

    it('is the agent username alone for the Basic AI Birthcert', () => {
      expect(defaultRevealFor('basic', legacyBasic)).toEqual(['aiBirthcert.agentUsername'])
    })

    it('reads the root of the kind asked for: a legacy Basic root does not make a Verified set legacy', () => {
      expect(defaultRevealFor('verified', legacyBasic)).toEqual(defaultRevealFor('verified'))
    })
  })

  // The point of a default is that it is safe to apply without asking: nothing about the owner as a person.
  it.each(['ownerName', 'ownerId', 'ownerIdType', 'ownerPhoneNumber', 'dob', 'dateOfBirth', 'ownerReference', 'ownerAddress', 'evidenceReference'])(
    'never includes %s',
    (field) => {
      for (const path of AGENT_CERT_TEMPLATES.flatMap(defaultRevealPaths)) {
        expect(path.endsWith('.' + field)).toBe(false)
      }
    },
  )

  it('hands out a copy, so a caller cannot change the standard set', () => {
    for (const vc of [undefined, legacyVerified, legacyBasic]) {
      const copy = defaultRevealFor('verified', vc)
      copy.push('verifiedAgentCert.dob')
      expect(defaultRevealFor('verified', vc)).not.toContain('verifiedAgentCert.dob')
      const basic = defaultRevealFor('basic', vc)
      basic.push('x.dob')
      expect(defaultRevealFor('basic', vc)).not.toContain('x.dob')
    }
  })
})
