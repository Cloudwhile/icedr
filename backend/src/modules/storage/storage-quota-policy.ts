import { BadRequestException } from '@nestjs/common';

type QuotaHierarchyClient = {
  user?: {
    aggregate?: (args: {
      _max: { storageQuotaBytes: true };
    }) => Promise<{ _max: { storageQuotaBytes: bigint | null } }>;
  };
  workspace?: {
    findMany?: (args: {
      select: {
        defaultUserQuotaBytes: true;
        id: true;
        quotaBytes: true;
      };
    }) => Promise<
      Array<{
        defaultUserQuotaBytes: bigint | null;
        id: string;
        quotaBytes: bigint | null;
      }>
    >;
  };
};

export function assertSafePositiveQuota(
  value: number | null | undefined,
  field: string,
) {
  if (value === null || value === undefined) return;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new BadRequestException(`${field} must be a positive safe integer`);
  }
}

export function assertWorkspaceDefaultUserQuotaHierarchy(input: {
  defaultUserQuotaBytes: bigint | null;
  storagePolicyQuotaBytes: bigint | null;
  workspaceQuotaBytes: bigint | null;
}) {
  if (
    input.storagePolicyQuotaBytes !== null &&
    input.storagePolicyQuotaBytes > 0n
  ) {
    if (
      input.workspaceQuotaBytes !== null &&
      input.workspaceQuotaBytes > input.storagePolicyQuotaBytes
    ) {
      throw new BadRequestException(
        'Workspace quota exceeds the storage policy quota',
      );
    }
    if (
      input.defaultUserQuotaBytes !== null &&
      input.defaultUserQuotaBytes > input.storagePolicyQuotaBytes
    ) {
      throw new BadRequestException(
        'Default user quota exceeds the storage policy quota',
      );
    }
  }
  if (
    input.workspaceQuotaBytes !== null &&
    input.defaultUserQuotaBytes !== null &&
    input.defaultUserQuotaBytes > input.workspaceQuotaBytes
  ) {
    throw new BadRequestException(
      'Default user quota exceeds the workspace quota',
    );
  }
}

export async function assertQuotaHierarchyAgainstPolicy(
  client: QuotaHierarchyClient,
  input: {
    overrideWorkspace?: {
      defaultUserQuotaBytes?: bigint | null;
      quotaBytes?: bigint | null;
      workspaceId: string;
    };
    storagePolicyQuotaBytes: bigint | null;
  },
) {
  const { storagePolicyQuotaBytes, overrideWorkspace } = input;
  if (storagePolicyQuotaBytes === null) return;

  const [workspaces, maxUserQuota] = await Promise.all([
    typeof client.workspace?.findMany === 'function'
      ? client.workspace.findMany({
          select: {
            id: true,
            quotaBytes: true,
            defaultUserQuotaBytes: true,
          },
        })
      : Promise.resolve([]),
    typeof client.user?.aggregate === 'function'
      ? client.user.aggregate({
          _max: { storageQuotaBytes: true },
        })
      : Promise.resolve({ _max: { storageQuotaBytes: null } }),
  ]);

  for (const workspace of workspaces) {
    const isOverridden = overrideWorkspace?.workspaceId === workspace.id;
    const effectiveWorkspaceQuota =
      isOverridden && overrideWorkspace.quotaBytes !== undefined
        ? overrideWorkspace.quotaBytes
        : workspace.quotaBytes;
    const effectiveDefaultUserQuota =
      isOverridden && overrideWorkspace.defaultUserQuotaBytes !== undefined
        ? overrideWorkspace.defaultUserQuotaBytes
        : workspace.defaultUserQuotaBytes;

    if (
      effectiveWorkspaceQuota !== null &&
      effectiveWorkspaceQuota > storagePolicyQuotaBytes
    ) {
      throw new BadRequestException(
        'Storage policy quota cannot be lower than an existing workspace quota',
      );
    }
    if (
      effectiveDefaultUserQuota !== null &&
      effectiveDefaultUserQuota > storagePolicyQuotaBytes
    ) {
      throw new BadRequestException(
        'Storage policy quota cannot be lower than an existing default user quota',
      );
    }
  }

  if (
    maxUserQuota._max.storageQuotaBytes !== null &&
    maxUserQuota._max.storageQuotaBytes > storagePolicyQuotaBytes
  ) {
    throw new BadRequestException(
      'Storage policy quota cannot be lower than an existing member quota',
    );
  }
}
