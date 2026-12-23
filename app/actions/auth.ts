"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { dbConnect } from "@/lib/mongodb";
import User from "@/lib/models/User";
import Session from "@/lib/models/Session";
import {
  generateAccessToken,
  generateRefreshToken,
  setAuthCookies,
  clearAuthCookies,
  SESSION_EXPIRY_MS,
  TokenPayload,
  getRoleDomainRedirectUrl,
} from "@/lib/auth";

export async function login(prevState: any, formData: FormData) {
  let redirectTarget = "/dashboard";
  try {
    await dbConnect();

    const email = formData.get("email")?.toString().trim().toLowerCase();
    const password = formData.get("password")?.toString();

    if (!email || !password) {
      return { error: "Please enter both email and password." };
    }

    const user = await User.findOne({ email });
    if (!user) {
      return { error: "Invalid email or password." };
    }

    if (user.status !== "Active") {
      return { error: "Your account is deactivated. Please contact support." };
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return { error: "Invalid email or password." };
    }

    // Get client info
    const headersList = await import("next/headers");
    const reqHeaders = await headersList.headers();
    const userAgent = reqHeaders.get("user-agent") || "unknown";
    const ipAddress = reqHeaders.get("x-forwarded-for") || "unknown";
    const host = reqHeaders.get("host") || "";

    // Create session in DB
    const expiresAt = new Date(Date.now() + SESSION_EXPIRY_MS);
    const session = new Session({
      userId: user._id,
      refreshToken: "temp", // updated below
      userAgent,
      ipAddress,
      expiresAt,
      lastActivityAt: new Date(),
    });
    await session.save();

    // Generate tokens
    const tokenPayload: TokenPayload = {
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      email: user.email,
      role: user.role,
      name: user.name,
    };

    const accessToken = generateAccessToken(tokenPayload);
    const refreshToken = generateRefreshToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
    });

    // Save refresh token back to session
    session.refreshToken = refreshToken;
    await session.save();

    // Set HTTP-only cookies
    await setAuthCookies(accessToken, refreshToken);

    // Calculate domain-based redirect target; otherwise go back to the page
    // the user was sent away from (only same-site relative paths)
    const requested = formData.get("redirect")?.toString() || "";
    const safeRequested =
      requested.startsWith("/") && !requested.startsWith("//") && !requested.startsWith("/login") ? requested : "";
    redirectTarget = getRoleDomainRedirectUrl(user.role, host) || safeRequested || "/dashboard";

  } catch (error: any) {
    console.error("Login action error:", error);
    return { error: error.message || "An unexpected error occurred during login." };
  }

  // Redirect to target URL on success
  redirect(redirectTarget);
}

export async function register(prevState: any, formData: FormData) {
  try {
    await dbConnect();

    const name = formData.get("name")?.toString().trim();
    const email = formData.get("email")?.toString().trim().toLowerCase();
    const password = formData.get("password")?.toString();
    const role = formData.get("role")?.toString() || "Team";

    if (!name || !email || !password) {
      return { error: "All fields (name, email, password) are required." };
    }

    if (password.length < 6) {
      return { error: "Password must be at least 6 characters long." };
    }

    // Check if email already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return { error: "An account with this email already exists." };
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = new User({
      name,
      email,
      password: hashedPassword,
      role,
      status: "Active",
    });
    await newUser.save();

  } catch (error: any) {
    console.error("Registration action error:", error);
    return { error: error.message || "An unexpected error occurred during registration." };
  }

  redirect("/login");
}

export async function logout(reason?: "idle") {
  try {
    await dbConnect();
    const cookieStore = await cookies();
    const refreshToken = cookieStore.get("refreshToken")?.value;

    if (refreshToken) {
      const decoded = jwt.decode(refreshToken) as { sessionId?: string };
      if (decoded && decoded.sessionId) {
        // Invalidate session in DB
        await Session.updateOne({ _id: decoded.sessionId }, { isValid: false });
      }
    }
  } catch (error) {
    console.error("Logout error:", error);
  } finally {
    await clearAuthCookies();
    redirect(reason === "idle" ? "/login?expired=1" : "/login");
  }
}
