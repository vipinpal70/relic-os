import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/mongodb";
import { verifyPermission } from "@/lib/middlewares/auth.middleware";
import Notification from "@/lib/models/Notification";

export const dynamic = "force-dynamic";

// List the logged-in user's notifications
export async function GET() {
  try {
    await dbConnect();
    const authResult = await verifyPermission();
    if (authResult instanceof NextResponse) return authResult;

    const items = await Notification.find({ userId: authResult.user.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return NextResponse.json(items);
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return NextResponse.json({ error: "Failed to fetch notifications" }, { status: 500 });
  }
}

// Mark notifications as read: body { id } for one, or { all: true } for all
export async function PATCH(request: Request) {
  try {
    await dbConnect();
    const authResult = await verifyPermission();
    if (authResult instanceof NextResponse) return authResult;

    const { id, all } = await request.json();
    const filter: any = { userId: authResult.user.id, isRead: false };
    if (!all) {
      if (!id) return NextResponse.json({ error: "id or all is required" }, { status: 400 });
      filter._id = id;
    }
    await Notification.updateMany(filter, { isRead: true });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error updating notifications:", error);
    return NextResponse.json({ error: "Failed to update notifications" }, { status: 500 });
  }
}
