import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getAuthHeader, fetchApi, fetchJson, ApiError } from './api'
import { createFetchMock, createErrorResponse, mockFetch } from '../test/fetch-mock'

vi.stubGlobal('fetch', mockFetch)

describe('api service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockClear()
    localStorage.removeItem('firebase_token')
  })

  describe('getAuthHeader', () => {
    it('returns token in Authorization header', async () => {
      localStorage.setItem('firebase_token', 'mock-token')

      const headers = await getAuthHeader()

      expect(headers).toHaveProperty('Authorization', 'Bearer mock-token')
    })

    it('returns empty object when no token', async () => {
      const headers = await getAuthHeader()

      expect(headers).toEqual({})
    })
  })

  describe('fetchApi', () => {
    it('merges auth headers with options', async () => {
      localStorage.setItem('firebase_token', 'mock-token')
      mockFetch.mockResolvedValueOnce(createFetchMock())

      await fetchApi('/api/test', { method: 'POST' })

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/test',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-token',
          }),
          credentials: 'include',
        })
      )
    })

    it('returns error response without throwing', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Server error', 500))

      const response = await fetchApi('/api/test')

      expect(response.ok).toBe(false)
      expect(response.status).toBe(500)
    })
  })

  describe('fetchJson', () => {
    it('returns the decoded body on success', async () => {
      mockFetch.mockResolvedValueOnce(
        createFetchMock({ json: () => Promise.resolve({ id: 'evt-1' }) })
      )

      await expect(fetchJson('/api/test')).resolves.toEqual({ id: 'evt-1' })
    })

    it('throws ApiError carrying status and detail', async () => {
      mockFetch.mockResolvedValueOnce(
        createFetchMock({
          ok: false,
          status: 409,
          statusText: 'Conflict',
          json: () => Promise.resolve({ detail: 'Already attached' }),
        })
      )

      let caught: unknown
      try {
        await fetchJson('/api/test')
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(ApiError)
      expect((caught as ApiError).status).toBe(409)
      expect((caught as ApiError).detail).toBe('Already attached')
      expect((caught as ApiError).message).toBe('Already attached')
    })

    it('joins validation detail messages into the ApiError message', async () => {
      mockFetch.mockResolvedValueOnce(
        createFetchMock({
          ok: false,
          status: 422,
          statusText: 'Unprocessable Entity',
          json: () =>
            Promise.resolve({ detail: [{ msg: 'first' }, { msg: 'second' }] }),
        })
      )

      let caught: unknown
      try {
        await fetchJson('/api/test')
      } catch (error) {
        caught = error
      }

      expect((caught as ApiError).message).toBe('first; second')
      expect((caught as ApiError).detail).toEqual([
        { msg: 'first' },
        { msg: 'second' },
      ])
    })
  })
})