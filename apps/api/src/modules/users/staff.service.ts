import type { CreateStaffInput, PersonDto, UserDto } from '@et/shared';
import { conflict, forbidden, notFound } from '../../shared/errors';
import type { Actor } from '../auth/actor';
import type { AuthService } from '../auth/auth.service';
import { toPersonDto, toUserDto } from './user.mapper';
import type { UsersRepository, UserWithOrg } from './users.repository';

/** People management. Organisers manage their own gate staff; the owner manages everyone. */
export function createStaffService(users: UsersRepository, auth: AuthService) {
  async function ownedStaff(actor: Actor, id: string) {
    const user = await users.findById(id);
    if (!user || user.role !== 'GATE_STAFF') throw notFound('Staff member');
    if (actor.role !== 'OWNER' && user.organiser_id !== actor.organiserId) throw forbidden();
    return user;
  }

  /** A new password never lets a disabled account back in, so say so instead of pretending. */
  function assertEnabled(user: UserWithOrg) {
    if (!user.active || user.organiser_active === false) {
      throw conflict('This account is disabled. Enable it first');
    }
  }

  return {
    /** The owner sees every organiser and gate staff login; an organiser their own gate staff. */
    async list(actor: Actor): Promise<PersonDto[]> {
      const rows =
        actor.role === 'OWNER'
          ? await users.listPeople({ organiserId: null, roles: ['ORGANISER', 'GATE_STAFF'] })
          : await users.listPeople({ organiserId: actor.organiserId, roles: ['GATE_STAFF'] });
      return rows.map(toPersonDto);
    },

    async create(actor: Actor, input: CreateStaffInput): Promise<UserDto> {
      if (await users.existsByPhoneOrEmail(input.phone, input.email)) {
        throw conflict('A user with this phone or email already exists', 'phone');
      }
      const row = await users.insert({
        name: input.name,
        phone: input.phone,
        email: input.email,
        password_hash: await auth.hashPassword(input.password),
        role: 'GATE_STAFF',
        organiser_id: actor.organiserId,
      });
      return toUserDto(
        (await users.findById(row.id)) ?? {
          ...row,
          organiser_name: null,
          organiser_active: null,
          organiser_commission_bps: null,
        },
      );
    },

    /** Owner only (checked by the route): sets a new password for any organiser or gate staff member. */
    async setPassword(id: string, password: string): Promise<void> {
      const user = await users.findById(id);
      if (!user || user.role === 'OWNER') throw notFound('User');
      assertEnabled(user);
      await auth.setPassword(user, password);
    },

    /**
     * Gate staff cannot reset a password alone: whoever manages them makes a code and tells them. The
     * code is shown once, works once and only for a few minutes.
     */
    async createResetCode(
      actor: Actor,
      id: string,
    ): Promise<{ code: string; phone: string; expiresAt: string }> {
      const user = await ownedStaff(actor, id);
      assertEnabled(user);
      const { code, expiresAt } = await auth.createStaffCode(user.id, actor.id);
      return { code, phone: user.phone, expiresAt: expiresAt.toISOString() };
    },

    async setActive(actor: Actor, id: string, active: boolean): Promise<UserDto> {
      const user = await ownedStaff(actor, id);
      await users.update(user.id, { active });
      return toUserDto({ ...user, active });
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
