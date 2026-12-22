import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Delete, Get, Patch, Post, Put } from '../../../shared/di.ts'
import { BaseController } from '../../../shared/layers.ts'
import { GROUP_SCHEMA, type ScimUserInput, ScimService, USER_SCHEMA } from './service.ts'

const SCIM = 'application/scim+json'
/** The SCIM base URL as the provider reached it, for resource locations. */
const baseOf = (req: FastifyRequest) => `${req.protocol}://${req.host}/v1/scim/v2`
type Body = ScimUserInput & { Operations?: { op?: string; path?: string; value?: unknown }[] }

/**
 * SCIM 2.0 for the identity provider (Okta, Entra ID, OneLogin, JumpCloud...): Users, with the bearer token
 * the server sets (SCIM_TOKEN). Mounted apart, behind that token; see app.ts.
 */
@Controller('/v1/scim/v2', ScimService)
export class ScimController extends BaseController<ScimService> {
  @Get('/ServiceProviderConfig')
  config(_req: FastifyRequest, reply: FastifyReply) {
    return reply.type(SCIM).send({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The SCIM_TOKEN set on the server', primary: true }],
    })
  }

  @Get('/ResourceTypes')
  types(req: FastifyRequest, reply: FastifyReply) {
    const user = { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: USER_SCHEMA, meta: { resourceType: 'ResourceType', location: `${baseOf(req)}/ResourceTypes/User` } }
    const group = { ...user, id: 'Group', name: 'Group', endpoint: '/Groups', schema: GROUP_SCHEMA, meta: { resourceType: 'ResourceType', location: `${baseOf(req)}/ResourceTypes/Group` } }
    return reply.type(SCIM).send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 2, Resources: [user, group] })
  }

  @Get('/Schemas')
  schemas(_req: FastifyRequest, reply: FastifyReply) {
    const attr = (name: string, type = 'string', extra: object = {}) => ({ name, type, multiValued: false, required: false, mutability: 'readWrite', returned: 'default', ...extra })
    const user = {
      id: USER_SCHEMA,
      name: 'User',
      attributes: [
        attr('userName', 'string', { required: true, uniqueness: 'server' }),
        attr('displayName'),
        attr('name', 'complex', { subAttributes: [attr('formatted'), attr('givenName'), attr('familyName')] }),
        attr('emails', 'complex', { multiValued: true, subAttributes: [attr('value'), attr('type'), attr('primary', 'boolean')] }),
        attr('active', 'boolean'),
        attr('externalId'),
      ],
    }
    const group = { id: GROUP_SCHEMA, name: 'Group', attributes: [attr('displayName', 'string', { required: true }), attr('members', 'complex', { multiValued: true, subAttributes: [attr('value'), attr('display')] }), attr('externalId')] }
    return reply.type(SCIM).send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 2, Resources: [user, group] })
  }

  @Get('/Users')
  async list(req: FastifyRequest<{ Querystring: { filter?: string; startIndex?: string; count?: string } }>, reply: FastifyReply) {
    const q = req.query
    return reply.type(SCIM).send(await this.service.list(q.filter, Number(q.startIndex ?? 1), q.count === undefined ? 100 : Number(q.count), baseOf(req)))
  }

  @Get('/Users/:id')
  async get(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.get(req.params.id, baseOf(req)))
  }

  @Post('/Users', { status: 201, scope: false })
  async create(req: FastifyRequest, reply: FastifyReply) {
    const user = await this.service.create((req.body ?? {}) as Body, baseOf(req))
    return reply.code(201).type(SCIM).header('location', user.meta.location).send(user)
  }

  @Put('/Users/:id', { scope: false })
  async replace(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.replace(req.params.id, (req.body ?? {}) as Body, baseOf(req)))
  }

  @Patch('/Users/:id', { scope: false })
  async patch(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.patch(req.params.id, ((req.body ?? {}) as Body).Operations ?? [], baseOf(req)))
  }

  @Delete('/Users/:id', { scope: false })
  async remove(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    await this.service.remove(req.params.id)
    return reply.code(204).send()
  }

  // ---------- groups: kept as the provider sends them; SCIM_GROUPS maps their names to project roles ----------

  @Get('/Groups')
  async groups(req: FastifyRequest<{ Querystring: { filter?: string; startIndex?: string; count?: string; excludedAttributes?: string } }>, reply: FastifyReply) {
    const q = req.query
    const withMembers = !/\bmembers\b/i.test(q.excludedAttributes ?? '')
    return reply.type(SCIM).send(await this.service.listGroups(q.filter, Number(q.startIndex ?? 1), q.count === undefined ? 100 : Number(q.count), baseOf(req), withMembers))
  }

  @Get('/Groups/:id')
  async group(req: FastifyRequest<{ Params: { id: string }; Querystring: { excludedAttributes?: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.getGroup(req.params.id, baseOf(req), !/\bmembers\b/i.test(req.query.excludedAttributes ?? '')))
  }

  @Post('/Groups', { status: 201, scope: false })
  async createGroup(req: FastifyRequest, reply: FastifyReply) {
    const group = await this.service.createGroup((req.body ?? {}) as Record<string, never>, baseOf(req))
    return reply.code(201).type(SCIM).header('location', group.meta.location).send(group)
  }

  @Put('/Groups/:id', { scope: false })
  async replaceGroup(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.replaceGroup(req.params.id, (req.body ?? {}) as Record<string, never>, baseOf(req)))
  }

  @Patch('/Groups/:id', { scope: false })
  async patchGroup(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    return reply.type(SCIM).send(await this.service.patchGroup(req.params.id, ((req.body ?? {}) as Body).Operations ?? [], baseOf(req)))
  }

  @Delete('/Groups/:id', { scope: false })
  async removeGroup(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    await this.service.removeGroup(req.params.id)
    return reply.code(204).send()
  }
}
