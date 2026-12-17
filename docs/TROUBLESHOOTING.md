# InfraLens Troubleshooting Guide

## Issue 001 — MongoDB Atlas DNS Resolution Failure

### Environment

- Windows 11
- Node.js 24
- Mongoose 9
- MongoDB Atlas

### Problem

Application startup failed while connecting to MongoDB Atlas.

### Error

- Error code: ECONNREFUSED
- System call: querySrv

### Investigation

1. Verified environment variable loading.
2. Tested MongoDB connectivity independently.
3. Inspected the underlying system error.
4. Identified a DNS SRV resolution failure.
5. Repeated the connection test with Google Public DNS.

### Root Cause

The default DNS resolution path failed to resolve
MongoDB Atlas SRV records.

### Resolution

Introduced an optional DNS_SERVERS environment variable
and configured Node.js DNS resolution before establishing
the database connection.

### Verification

The independent connection test succeeded using
Google Public DNS with Mongoose readyState equal to 1.

### Additional Improvement

Introduced explicit database selection through the
MONGODB_DB_NAME environment variable.
