import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  listCollections,
  getCollection,
  createCollection,
  updateCollection,
  deleteCollection,
} from './service'
import type { SupabaseClient } from '@supabase/supabase-js'

describe('AI Knowledge Base Collections Service Layer (Plan 05-02)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function createMockSupabase(initialState?: {
    collections?: Array<{
      id: string
      account_id: string
      name: string
      description?: string | null
      embedding_provider?: string
      embedding_model?: string
      embedding_dimensions?: number
      is_default?: boolean
      created_at?: string
      updated_at?: string
    }>
    documents?: Array<{
      id: string
      account_id: string
      collection_id: string | null
    }>
  }) {
    const collections = [...(initialState?.collections || [])]
    const documents = [...(initialState?.documents || [])]

    return {
      from: vi.fn((table: string) => {
        if (table === 'ai_knowledge_collections') {
          return {
            select: vi.fn().mockImplementation(() => {
              // Handle select('id') for delete/find
              return {
                eq: vi.fn().mockImplementation((col1: string, val1: unknown) => {
                  if (col1 === 'account_id') {
                    // Chained query for listing
                    return {
                      order: vi.fn().mockImplementation((orderCol1: string, { ascending: asc1 }) => ({
                        order: vi.fn().mockImplementation((orderCol2: string, { ascending: asc2 }) => {
                          const filtered = collections
                            .filter((c) => c.account_id === val1)
                            .sort((a, b) => {
                              if (orderCol1 === 'is_default') {
                                const aVal = a.is_default ? 1 : 0
                                const bVal = b.is_default ? 1 : 0
                                if (aVal !== bVal) {
                                  return asc1 ? aVal - bVal : bVal - aVal
                                }
                              }
                              if (orderCol2 === 'created_at') {
                                const aDate = new Date(a.created_at || 0).getTime()
                                const bDate = new Date(b.created_at || 0).getTime()
                                return asc2 ? aDate - bDate : bDate - aDate
                              }
                              return 0
                            })
                          return Promise.resolve({ data: filtered, error: null })
                        }),
                      })),
                    }
                  }

                  if (col1 === 'id') {
                    // ID + account_id single lookup
                    return {
                      eq: vi.fn().mockImplementation((col2: string, val2: unknown) => ({
                        maybeSingle: vi.fn().mockImplementation(() => {
                          const match = collections.find(
                            (c) => c.id === val1 && c[col2 as keyof typeof c] === val2,
                          )
                          return Promise.resolve({ data: match || null, error: null })
                        }),
                      })),
                    }
                  }

                  return {
                    eq: vi.fn().mockReturnValue({
                      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
                    }),
                  }
                }),
              }
            }),

            insert: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
              const newRow = {
                id: (payload.id as string) || `col-${collections.length + 1}`,
                account_id: payload.account_id as string,
                name: payload.name as string,
                description: (payload.description as string) || null,
                embedding_provider: (payload.embedding_provider as string) || 'openai',
                embedding_model: (payload.embedding_model as string) || 'text-embedding-3-small',
                embedding_dimensions: Number(payload.embedding_dimensions ?? 1536),
                is_default: Boolean(payload.is_default),
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              }
              collections.push(newRow)
              return {
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({ data: newRow, error: null }),
                }),
              }
            }),

            update: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
              return {
                eq: vi.fn().mockImplementation((col1: string, val1: unknown) => {
                  return {
                    eq: vi.fn().mockImplementation((col2: string, val2: unknown) => {
                      // Case 1: resetting is_default (.eq('account_id', accountId).eq('is_default', true))
                      if (col1 === 'account_id' && col2 === 'is_default') {
                        collections.forEach((c) => {
                          if (c.account_id === val1 && c.is_default === val2) {
                            Object.assign(c, payload)
                          }
                        })
                        return Promise.resolve({ error: null })
                      }

                      // Case 2: updating specific row (.eq('id', collectionId).eq('account_id', accountId))
                      const target = collections.find(
                        (c) =>
                          (col1 === 'id' ? c.id === val1 : c.account_id === val1) &&
                          (col2 === 'account_id' ? c.account_id === val2 : c.id === val2),
                      )

                      if (target) {
                        Object.assign(target, payload, { updated_at: new Date().toISOString() })
                      }

                      return {
                        select: vi.fn().mockReturnValue({
                          single: vi.fn().mockResolvedValue({
                            data: target || null,
                            error: target ? null : new Error('Not found'),
                          }),
                        }),
                      }
                    }),
                  }
                }),
              }
            }),

            delete: vi.fn().mockImplementation(() => ({
              eq: vi.fn().mockImplementation((col1: string, val1: unknown) => ({
                eq: vi.fn().mockImplementation((col2: string, val2: unknown) => {
                  const idx = collections.findIndex(
                    (c) =>
                      (col1 === 'id' ? c.id === val1 : c.account_id === val1) &&
                      (col2 === 'account_id' ? c.account_id === val2 : c.id === val2),
                  )
                  if (idx >= 0) {
                    collections.splice(idx, 1)
                  }
                  return Promise.resolve({ error: null })
                }),
              })),
            })),
          }
        }

        if (table === 'ai_knowledge_documents') {
          return {
            select: vi.fn().mockImplementation((fields?: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.count === 'exact' && opts?.head) {
                // Count for specific collection
                return {
                  eq: vi.fn().mockImplementation((col1: string, val1: unknown) => ({
                    eq: vi.fn().mockImplementation((col2: string, val2: unknown) => {
                      const matchingDocs = documents.filter(
                        (d) =>
                          (col1 === 'collection_id' ? d.collection_id === val1 : d.account_id === val1) &&
                          (col2 === 'account_id' ? d.account_id === val2 : d.collection_id === val2),
                      )
                      return Promise.resolve({ count: matchingDocs.length, error: null })
                    }),
                  })),
                }
              }

              // All documents for account
              return {
                eq: vi.fn().mockImplementation((col: string, val: unknown) => {
                  const filtered = documents.filter((d) => d[col as keyof typeof d] === val)
                  return Promise.resolve({ data: filtered, error: null })
                }),
              }
            }),
          }
        }

        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }
      }),
    } as unknown as SupabaseClient
  }

  describe('listCollections', () => {
    it('returns collections ordered with is_default first and aggregates document count', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-secondary',
            account_id: 'acc-1',
            name: 'Secondary Collection',
            is_default: false,
            created_at: '2026-01-01T00:00:00Z',
          },
          {
            id: 'col-default',
            account_id: 'acc-1',
            name: 'Default Collection',
            is_default: true,
            created_at: '2026-01-02T00:00:00Z',
          },
        ],
        documents: [
          { id: 'doc-1', account_id: 'acc-1', collection_id: 'col-default' },
          { id: 'doc-2', account_id: 'acc-1', collection_id: 'col-default' },
          { id: 'doc-3', account_id: 'acc-1', collection_id: 'col-secondary' },
        ],
      })

      const collections = await listCollections(mockSupabase, 'acc-1')

      expect(collections).toHaveLength(2)
      // is_default collection is first
      expect(collections[0].id).toBe('col-default')
      expect(collections[0].is_default).toBe(true)
      expect(collections[0].document_count).toBe(2)

      // secondary collection is second
      expect(collections[1].id).toBe('col-secondary')
      expect(collections[1].is_default).toBe(false)
      expect(collections[1].document_count).toBe(1)
    })

    it('returns empty array when account has no collections', async () => {
      const mockSupabase = createMockSupabase()
      const collections = await listCollections(mockSupabase, 'acc-empty')
      expect(collections).toEqual([])
    })
  })

  describe('createCollection', () => {
    it('creates a new collection and resets previous default if new collection is default', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-prev-default',
            account_id: 'acc-1',
            name: 'Old Default',
            is_default: true,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      })

      const created = await createCollection(mockSupabase, 'acc-1', {
        name: 'New Default KB',
        description: 'New default collection',
        is_default: true,
      })

      expect(created.id).toBeDefined()
      expect(created.name).toBe('New Default KB')
      expect(created.is_default).toBe(true)
      expect(created.embedding_provider).toBe('openai')
      expect(created.embedding_dimensions).toBe(1536)

      // Query all collections to verify old default was reset
      const all = await listCollections(mockSupabase, 'acc-1')
      const oldDefault = all.find((c) => c.id === 'col-prev-default')
      expect(oldDefault?.is_default).toBe(false)
    })

    it('creates a non-default collection without altering existing default', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-existing-default',
            account_id: 'acc-1',
            name: 'Existing Default',
            is_default: true,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      })

      const created = await createCollection(mockSupabase, 'acc-1', {
        name: 'Specialized KB',
        is_default: false,
      })

      expect(created.is_default).toBe(false)

      const all = await listCollections(mockSupabase, 'acc-1')
      const existing = all.find((c) => c.id === 'col-existing-default')
      expect(existing?.is_default).toBe(true)
    })

    it('fails validation when collection name is empty', async () => {
      const mockSupabase = createMockSupabase()

      await expect(
        createCollection(mockSupabase, 'acc-1', {
          name: '   ',
        }),
      ).rejects.toThrow()
    })
  })

  describe('getCollection', () => {
    it('enforces tenant isolation and returns null when queried with wrong accountId', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-secret',
            account_id: 'acc-tenant-a',
            name: 'Tenant A Secret KB',
            is_default: true,
          },
        ],
      })

      // Query from tenant A succeeds
      const tenantACol = await getCollection(mockSupabase, 'acc-tenant-a', 'col-secret')
      expect(tenantACol).not.toBeNull()
      expect(tenantACol?.name).toBe('Tenant A Secret KB')

      // Query from tenant B returns null (isolation enforced)
      const tenantBCol = await getCollection(mockSupabase, 'acc-tenant-b', 'col-secret')
      expect(tenantBCol).toBeNull()
    })

    it('returns null when collection ID does not exist', async () => {
      const mockSupabase = createMockSupabase()
      const col = await getCollection(mockSupabase, 'acc-1', 'non-existent')
      expect(col).toBeNull()
    })
  })

  describe('updateCollection', () => {
    it('updates name and description while keeping embedding fields immutable', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-1',
            account_id: 'acc-1',
            name: 'Old Name',
            description: 'Old Description',
            embedding_provider: 'openai',
            embedding_model: 'text-embedding-3-small',
            embedding_dimensions: 1536,
            is_default: false,
          },
        ],
      })

      const updated = await updateCollection(mockSupabase, 'acc-1', 'col-1', {
        name: 'New Name',
        description: 'Updated Description',
        // Attempting to pass embedding modifications (cast as any)
        ...({ embedding_dimensions: 768, embedding_model: 'custom' } as Record<string, unknown>),
      })

      expect(updated.name).toBe('New Name')
      expect(updated.description).toBe('Updated Description')
      // Immutable configuration remains unchanged
      expect(updated.embedding_dimensions).toBe(1536)
      expect(updated.embedding_model).toBe('text-embedding-3-small')
    })

    it('throws error when collection not found for update', async () => {
      const mockSupabase = createMockSupabase()

      await expect(
        updateCollection(mockSupabase, 'acc-1', 'non-existent', {
          name: 'Renamed',
        }),
      ).rejects.toThrow('Collection not found')
    })

    it('clears previous default if updated collection becomes default', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-old-default',
            account_id: 'acc-1',
            name: 'Old Default',
            is_default: true,
          },
          {
            id: 'col-promoted',
            account_id: 'acc-1',
            name: 'Soon Default',
            is_default: false,
          },
        ],
      })

      const updated = await updateCollection(mockSupabase, 'acc-1', 'col-promoted', {
        is_default: true,
      })

      expect(updated.is_default).toBe(true)

      const all = await listCollections(mockSupabase, 'acc-1')
      const old = all.find((c) => c.id === 'col-old-default')
      expect(old?.is_default).toBe(false)
    })
  })

  describe('deleteCollection', () => {
    it('deletes collection successfully when belonging to account', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-to-delete',
            account_id: 'acc-1',
            name: 'To Delete',
            is_default: false,
          },
        ],
      })

      await deleteCollection(mockSupabase, 'acc-1', 'col-to-delete')

      const remaining = await listCollections(mockSupabase, 'acc-1')
      expect(remaining).toHaveLength(0)
    })

    it('throws error if collection not found or belongs to another tenant', async () => {
      const mockSupabase = createMockSupabase({
        collections: [
          {
            id: 'col-other-tenant',
            account_id: 'acc-other',
            name: 'Other Tenant KB',
          },
        ],
      })

      await expect(deleteCollection(mockSupabase, 'acc-1', 'col-other-tenant')).rejects.toThrow(
        'Collection not found',
      )
    })
  })
})
