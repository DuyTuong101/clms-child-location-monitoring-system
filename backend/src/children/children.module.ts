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
import { DatabaseModule, SqliteDatabase } from '../database/sqlite-database.js';

type ChildProfile = {
  id: string;
  displayName: string;
};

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

  get(parentId: string, id: string): ChildProfile {
    const profile = this.database.connection
      .prepare(
        `
      SELECT id, display_name AS displayName FROM child_profiles WHERE id = ? AND parent_id = ?
    `,
      )
      .get(id, parentId) as ChildProfile | undefined;
    if (!profile) {
      throw new NotFoundException();
    }
    return profile;
  }

  rename(parentId: string, id: string, displayName: string): ChildProfile {
    const profile = this.database.connection
      .prepare(
        `
      UPDATE child_profiles SET display_name = ? WHERE id = ? AND parent_id = ?
      RETURNING id, display_name AS displayName
    `,
      )
      .get(displayName, id, parentId) as ChildProfile | undefined;
    if (!profile) {
      throw new NotFoundException();
    }
    return profile;
  }
}

@Controller('children')
class ChildrenController {
  constructor(private readonly profiles: ChildProfiles) {}

  @Get()
  list(@CurrentUser('id') parentId: string): ChildProfile[] {
    return this.profiles.list(parentId);
  }

  @Get(':id')
  get(
    @CurrentUser('id') parentId: string,
    @Param('id') id: string,
  ): ChildProfile {
    return this.profiles.get(parentId, id);
  }

  @Patch(':id')
  rename(
    @CurrentUser('id') parentId: string,
    @Param('id') id: string,
    @Body({ schema: renameBody }) { displayName }: z.infer<typeof renameBody>,
  ): ChildProfile {
    return this.profiles.rename(parentId, id, displayName);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [ChildrenController],
  providers: [ChildProfiles],
})
export class ChildrenModule {}
