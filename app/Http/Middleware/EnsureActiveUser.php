<?php

namespace App\Http\Middleware;

use App\Enums\UserRole;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class EnsureActiveUser
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        $retiredManager = $user?->role === UserRole::Manager;
        $unassigned = $user !== null && $user->branch_id === null && ! $user->isOwner();

        if ($user !== null && (! $user->is_active || $retiredManager || $unassigned)) {
            Auth::logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return redirect()->route('login')->withErrors([
                'email' => match (true) {
                    $retiredManager => 'Manager accounts are no longer supported. Contact the owner.',
                    ! $user->is_active => 'This account has been deactivated. Contact the station owner.',
                    $unassigned => 'This account is not assigned to a branch. Contact the station owner.',
                    default => 'This account cannot access the station. Contact the station owner.',
                },
            ]);
        }

        return $next($request);
    }
}
