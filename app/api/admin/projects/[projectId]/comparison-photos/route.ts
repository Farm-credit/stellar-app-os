/**
 * Comparison Photos API
 * Handles before/after image comparisons for reforestation projects.
 * 
 * Endpoints:
 * GET /api/admin/projects/[projectId]/comparison-photos - Fetch comparison photos
 * POST /api/admin/projects/[projectId]/comparison-photos - Upload a comparison photo
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Mock comparison photo data for demonstration purposes.
 * In production, this would be stored in a database with proper persistence.
 */
interface ComparisonPhoto {
  id: string;
  projectId: string;
  imageType: 'before' | 'after';
  imageUrl: string;
  dateStamp: string;
  uploadedBy: string;
  createdAt: string;
}

// In-memory storage for demonstration - replace with database in production
const comparisonPhotosStore: Map<string, ComparisonPhoto[]> = new Map();

// Helper: Generate a unique ID
function generateId(): string {
  return `photo-${Math.random().toString(36).substr(2, 9)}`;
}

// Helper: Get current ISO date string
function currentDateString(): string {
  return new Date().toISOString();
}

/**
 * GET /api/admin/projects/[projectId]/comparison-photos
 * Fetch comparison photos for a specific project
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { projectId: string } }
) {
  const { projectId } = params;

  // Retrieve stored photos for this project
  const photos = comparisonPhotosStore.get(projectId) || [];

  return NextResponse.json({ photos });
}

/**
 * POST /api/admin/projects/[projectId]/comparison-photos
 * Upload a before/after comparison photo for a project
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { projectId: string } }
) {
  const { projectId } = params;

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const imageType = formData.get('imageType') as 'before' | 'after';
    const dateStamp = formData.get('dateStamp') as string;

    if (!file) {
      return NextResponse.json(
        { error: 'No file provided' },
        { status: 400 }
      );
    }

    if (!imageType) {
      return NextResponse.json(
        { error: 'Image type (before/after) is required' },
        { status: 400 }
      );
    }

    // Validate file type (accept image files)
    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type) && !file.name.match(/\.(jpg|jpeg|png|webp)$/i)) {
      return NextResponse.json(
        { error: 'Invalid file type. Please upload JPEG, PNG, or WebP images.' },
        { status: 400 }
      );
    }

    // Validate file size (limit to 10MB)
    const maxSize = 10 * 1024 * 1024; // 10MB
    if (file.size > maxSize) {
      return NextResponse.json(
        { error: 'File too large. Maximum size is 10MB.' },
        { status: 400 }
      );
    }

    // In a production system, we would:
    // 1. Upload the file to storage (S3, etc.)
    // 2. Generate optimized URLs
    // 3. Store metadata in database
    
    // For this demonstration, we'll create a mock URL and store the metadata
    const fileExt = file.name.split('.').pop();
    const imageUrl = `/placeholder-${imageType}.jpg?random=${Math.random()}`;
    const photoId = generateId();
    const createdAt = currentDateString();
    const uploadDate = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    const photo: ComparisonPhoto = {
      id: photoId,
      projectId,
      imageType,
      imageUrl,
      dateStamp: dateStamp || uploadDate,
      uploadedBy: 'admin', // In production, get from auth context
      createdAt,
    };

    // Store the photo
    if (!comparisonPhotosStore.has(projectId)) {
      comparisonPhotosStore.set(projectId, []);
    }
    comparisonPhotosStore.get(projectId)!.push(photo);

    return NextResponse.json({ photo, success: true });
  } catch (error: any) {
    console.error('Error uploading comparison photo:', error);
    return NextResponse.json(
      { error: error.message ?? 'Failed to upload comparison photo' },
      { status: 500 }
    );
  }
}