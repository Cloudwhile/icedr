import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { FileNodeSpaceScope } from './file-nodes.dto';

export const fileTagColors = [
  'blue',
  'green',
  'amber',
  'red',
  'purple',
  'slate',
] as const;

export type FileTagColor = (typeof fileTagColors)[number];

export function normalizeFileTagColor(value?: string | null): FileTagColor {
  if (value && (fileTagColors as readonly string[]).includes(value)) {
    return value as FileTagColor;
  }
  return 'blue';
}

export type FileTagSummary = {
  id: string;
  name: string;
  color: FileTagColor;
};

export type FileTagResponse = FileTagSummary & {
  workspaceId: string;
  spaceScope: FileNodeSpaceScope;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export class ListFileTagsQueryDto {
  @IsString()
  @IsOptional()
  workspaceId?: string;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;
}

export class CreateFileTagDto {
  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @IsIn(['workspace', 'personal'])
  @IsOptional()
  spaceScope?: FileNodeSpaceScope;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name!: string;

  @IsIn(fileTagColors)
  @IsOptional()
  color?: FileTagColor;
}

export class UpdateFileTagDto {
  @IsString()
  @MaxLength(40)
  @IsOptional()
  name?: string;

  @IsIn(fileTagColors)
  @IsOptional()
  color?: FileTagColor;
}

export class MergeFileTagDto {
  @IsString()
  @IsNotEmpty()
  targetTagId!: string;
}

export class UpdateFileNodeTagsDto {
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  tagIds!: string[];
}
