import { SetMetadata } from '@nestjs/common';
// Generated Prisma 7 client (see prisma.service.ts for why not '@prisma/client').
// `.js` extension required: this package is ESM ("type": "module", nodenext).
import { Role } from '../generated/prisma/client.js';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
