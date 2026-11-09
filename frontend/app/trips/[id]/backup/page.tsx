'use client';

import { useParams } from 'next/navigation';
import { BackupWorkspace } from '../../backup-workspace';

export default function TripBackupPage() {
  const { id } = useParams<{ id: string }>();
  return <BackupWorkspace key={id} tripId={id} />;
}
