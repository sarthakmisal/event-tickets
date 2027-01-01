import type { PersonDto, UserDto } from '@et/shared';
import type { PersonRow, UserWithOrg } from './users.repository';

export const toUserDto = (u: UserWithOrg): UserDto => ({
  id: u.id,
  name: u.name,
  role: u.role,
  phone: u.phone,
  email: u.email,
  organiserId: u.organiser_id,
  organiserName: u.organiser_name,
  active: u.active,
  commissionBps: u.role === 'ORGANISER' ? u.organiser_commission_bps : null,
});

export const toPersonDto = (p: PersonRow): PersonDto => ({
  ...toUserDto(p),
  entries: p.entries,
  exits: p.exits,
  rejected: p.rejected,
  lastScanAt: p.last_scan_at?.toISOString() ?? null,
  lastLoginAt: p.last_login_at?.toISOString() ?? null,
});
