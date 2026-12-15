import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { dbConnect } from "@/lib/mongodb";
import Session from "@/lib/models/Session";
import User from "@/lib/models/User";
import { 
  verifyRefreshToken, 
  generateAccessToken, 
  generateRefreshToken, 
  setAuthCookies, 
  TokenPayload 
} from "@/lib/auth";

export const dynamic = "force-dynamic";

// Behind nginx/PM2, request.url points at the internal server (e.g. localhost:4005).
// Build redirect URLs from the public host the browser actually used.
function publicUrl(path: string, request: Request): URL {
  const h = request.headers;
  const host = h.get("x-forwarded-host") || h.get("host");
  if (!host || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && !h.get("x-forwarded-host")) {
    return new URL(path, request.url);
  }
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || new URL(request.url).protocol.replace(":", "");
  const safePath = path.startsWith("/") && !path.startsWith("//") ? path : "/dashboard";
  return new URL(safePath, `${proto}://${host.split(",")[0].trim()}`);
}

export async function GET(request: Request) {
  try {
    await dbConnect();
    const { searchParams } = new URL(request.url);
    const redirectTo = searchParams.get("redirect_to") || "/dashboard";

    const cookieStore = await cookies();
    const refreshToken = cookieStore.get("refreshToken")?.value;

    if (!refreshToken) {
      return NextResponse.redirect(publicUrl("/login", request));
    }

    const decoded = verifyRefreshToken(refreshToken);
    if (!decoded) {
      return NextResponse.redirect(publicUrl("/login", request));
    }

    // Find the session in MongoDB
    const session = await Session.findOne({
      _id: decoded.sessionId,
      userId: decoded.userId,
      refreshToken,
      isValid: true,
    });

    if (!session || session.expiresAt <= new Date()) {
      return NextResponse.redirect(publicUrl("/login", request));
    }

    const user = await User.findById(decoded.userId);
    if (!user || user.status !== "Active") {
      return NextResponse.redirect(publicUrl("/login", request));
    }

    // Generate new tokens
    const tokenPayload: TokenPayload = {
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      email: user.email,
      role: user.role,
      name: user.name,
    };
    
    const newAccessToken = generateAccessToken(tokenPayload);
    const newRefreshToken = generateRefreshToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
    });

    // Update database session
    session.refreshToken = newRefreshToken;
    await session.save();

    // Set new cookies
    await setAuthCookies(newAccessToken, newRefreshToken);

    return NextResponse.redirect(publicUrl(redirectTo, request));
  } catch (error) {
    console.error("Token refresh route error:", error);
    return NextResponse.redirect(publicUrl("/login", request));
  }
}
