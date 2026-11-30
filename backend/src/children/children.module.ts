import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { CHILDREN_ROUTE } from '../configure-http.js';
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';
import { ChildPairingController, ChildPairings } from './child-pairing.js';

type ChildProfile = {
  id: string;
  displayName: string;
};

type OwnedProfile = { parentId: string; profileId: string };

const renameBody = z.strictObject({
  displayName: z.string().trim().min(1).max(100),
});

@Injectable()
class ChildProfiles {
  constructor(private readonly database: SqliteDatabase) {}

  list(parentId: string): ChildProfile[] {
    return this.database.connection
      .prepare(
        `
      SELECT id, display_name AS displayName FROM child_profiles WHERE parent_id = ? ORDER BY id
    `,
      )
      .all(parentId) as ChildProfile[];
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

  @Get(':id')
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
    @Body({ schema: renameBody }) { displayName }: z.infer<typeof renameBody>,
  ): ChildProfile {
    return this.profiles.rename({ parentId, profileId }, displayName);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [ChildrenController, ChildPairingController],
  providers: [ChildProfiles, ChildPairings],
})
export class ChildrenModule {}
