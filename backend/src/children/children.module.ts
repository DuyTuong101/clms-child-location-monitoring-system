import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { AuditedRead } from '../audit/audited.js';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';
import { GeofencesModule } from '../geofences/geofences.module.js';
import { ChildPairingController, ChildPairings } from './child-pairing.js';

type ChildProfile = {
  id: string;
  displayName: string;
};

type OwnedProfile = { parentId: string; profileId: string };

const displayNameBody = z.strictObject({
  displayName: z.string().trim().min(1).max(100),
});

@Injectable()
class ChildProfiles {
  constructor(private readonly database: SqliteDatabase) {}

  list(parentId: string): ChildProfile[] {
    return this.database.connection
      .prepare(
        `
      SELECT id, display_name AS displayName FROM child_profiles WHERE parent_id = ? ORDER BY display_name COLLATE NOCASE, id
    `,
      )
      .all(parentId) as ChildProfile[];
  }

  create(parentId: string, displayName: string): ChildProfile {
    return this.database.connection
      .prepare(
        `
      INSERT INTO child_profiles (id, parent_id, display_name) VALUES ($id, $parentId, $displayName)
      RETURNING id, display_name AS displayName
    `,
      )
      .get({ id: randomUUID(), parentId, displayName }) as ChildProfile;
  }

  get(owner: OwnedProfile): ChildProfile {
    const profile = this.database.connection
      .prepare(
        `
      SELECT id, display_name AS displayName FROM child_profiles WHERE id = $profileId AND parent_id = $parentId
    `,
      )
      .get(owner) as ChildProfile | undefined;
    if (!profile) {
      throw new NotFoundException();
    }
    return profile;
  }

  rename(owner: OwnedProfile, displayName: string): ChildProfile {
    const profile = this.database.connection
      .prepare(
        `
      UPDATE child_profiles SET display_name = $displayName WHERE id = $profileId AND parent_id = $parentId
      RETURNING id, display_name AS displayName
    `,
      )
      .get({ ...owner, displayName }) as ChildProfile | undefined;
    if (!profile) {
      throw new NotFoundException();
    }
    return profile;
  }
}

@Controller(CHILDREN_ROUTE)
class ChildrenController {
  constructor(private readonly profiles: ChildProfiles) {}

  @Get()
  list(@CurrentUser('id') parentId: string): ChildProfile[] {
    return this.profiles.list(parentId);
  }

  @Post()
  create(
    @CurrentUser('id') parentId: string,
    @Body({ schema: displayNameBody })
    { displayName }: z.infer<typeof displayNameBody>,
  ): ChildProfile {
    return this.profiles.create(parentId, displayName);
  }

  @Get(':id')
  @AuditedRead('PROFILE_READ')
  get(
    @CurrentUser('id') parentId: string,
    @Param('id') profileId: string,
  ): ChildProfile {
    return this.profiles.get({ parentId, profileId });
  }

  @Patch(':id')
  rename(
    @CurrentUser('id') parentId: string,
    @Param('id') profileId: string,
    @Body({ schema: displayNameBody })
    { displayName }: z.infer<typeof displayNameBody>,
  ): ChildProfile {
    return this.profiles.rename({ parentId, profileId }, displayName);
  }
}

@Module({
  imports: [DatabaseModule, GeofencesModule],
  controllers: [ChildrenController, ChildPairingController],
  providers: [ChildProfiles, ChildPairings],
})
export class ChildrenModule {}
