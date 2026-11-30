import { describe, it, expect } from 'vitest'
import {
  BASIC_DEFAULT_REVEAL,
  MAINNET_BASIC_DEFAULT_REVEAL,
  MAINNET_VERIFIED_DEFAULT_REVEAL,
  VERIFIED_DEFAULT_REVEAL,
  defaultRevealFor,
} from '../default-reveal'

const TESTNET = 'zetrix:testnet'
const MAINNET = 'zetrix:mainnet'

describe('the standard set create_verification_qr reveals', () => {
  describe('on testnet (Agent Cert templates)', () => {
    it('is agentName, evidenceProvider and ownerVerified for the Verified Agent Cert', () => {
      expect(VERIFIED_DEFAULT_REVEAL).toEqual([
        'verifiedAgentCert.agentName',
        'verifiedAgentCert.evidenceProvider',
        'verifiedAgentCert.ownerVerified',
      ])
      expect(defaultRevealFor('verified', TESTNET)).toEqual(VERIFIED_DEFAULT_REVEAL)
    })

    it('is the agent name alone for the Basic Agent Cert', () => {
      expect(BASIC_DEFAULT_REVEAL).toEqual(['basicAgentCert.agentName'])
      expect(defaultRevealFor('basic', TESTNET)).toEqual(BASIC_DEFAULT_REVEAL)
    })
  })

  describe('on mainnet (AI Birthcert templates, unchanged)', () => {
    it('is agentName, evidenceProvider and ownerVerified for the Verified AI Birthcert', () => {
      expect(MAINNET_VERIFIED_DEFAULT_REVEAL).toEqual([
        'verifiedAiBirthcert.agentName',
        'verifiedAiBirthcert.evidenceProvider',
        'verifiedAiBirthcert.ownerVerified',
      ])
      expect(defaultRevealFor('verified', MAINNET)).toEqual(MAINNET_VERIFIED_DEFAULT_REVEAL)
    })

    it('is the agent username alone for the Basic AI Birthcert', () => {
      expect(MAINNET_BASIC_DEFAULT_REVEAL).toEqual(['aiBirthcert.agentUsername'])
      expect(defaultRevealFor('basic', MAINNET)).toEqual(MAINNET_BASIC_DEFAULT_REVEAL)
    })

    it('treats any network string without "testnet" as mainnet', () => {
      expect(defaultRevealFor('verified', 'something-else')).toEqual(MAINNET_VERIFIED_DEFAULT_REVEAL)
    })
  })

  // The point of a default is that it is safe to apply without asking: nothing about the owner as a person.
  it.each(['ownerName', 'ownerId', 'ownerIdType', 'ownerPhoneNumber', 'dob', 'ownerReference', 'ownerAddress', 'evidenceReference'])(
    'never includes %s',
    (field) => {
      for (const path of [...VERIFIED_DEFAULT_REVEAL, ...BASIC_DEFAULT_REVEAL, ...MAINNET_VERIFIED_DEFAULT_REVEAL, ...MAINNET_BASIC_DEFAULT_REVEAL]) {
        expect(path.endsWith('.' + field)).toBe(false)
      }
    },
  )

  it('hands out a copy, so a caller cannot change the standard set', () => {
    for (const network of [TESTNET, MAINNET]) {
      const copy = defaultRevealFor('verified', network)
      copy.push('verifiedAgentCert.dob')
      expect(defaultRevealFor('verified', network)).not.toContain('verifiedAgentCert.dob')
      const basic = defaultRevealFor('basic', network)
      basic.push('x.dob')
      expect(defaultRevealFor('basic', network)).not.toContain('x.dob')
    }
  })
})
