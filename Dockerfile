# syntax = docker/dockerfile:1

# The one home of the Bun version: the local checks read it from this line
# (scripts/pinned-bun.sh). Change it in .github/workflows/ci.yml too.
ARG BUN_VERSION=1.4.4
FROM oven/bun:${BUN_VERSION}-slim AS base

# Bun app lives here.
# 1. If the /app directory doesn't exist in the container, Docker will create it
# 2. All following commands will be executed relative to this /app directory
# 3. When you eventually run the container, /app will be the default working directory
WORKDIR /app

# Set production environment
ENV NODE_ENV="production"


# Throw-away build stage to reduce size of final image
FROM base AS build

# Install packages needed to build node modules
RUN apt-get update -qq -o APT::Update::Error-Mode=any && \
    apt-get install --no-install-recommends -y build-essential pkg-config python-is-python3

# Install node modules
COPY --link bun.lock package.json ./
RUN bun install --ci

# Install frontend node modules
COPY --link frontend/bun.lock frontend/package.json ./frontend/
RUN cd frontend && bun install --ci

# Copy application code
COPY --link . .

# Change to frontend and build the frontend app
WORKDIR /app/frontend
RUN bun run build
# The phone app's files, from the same build: the server gives them to the app
# (server/app-build.ts). The deploy compares their id with the tested one.
RUN bun ../mobile/build-app.ts
# Remove files in the frontend except the dist folder -- DO NOT CHANGE THIS LINE
RUN find . -mindepth 1 ! -regex '^./dist\(/.*\)?' -delete

# Final stage for app image
FROM base

# Copy built application
COPY --from=build /app /app

# Run as an unprivileged user. /app stays owned by root, so the app can read
# its code and frontend build but cannot change them. Not the image's own
# "bun" user: Docker does not remap user ids, and uid 1000 is the first login
# user on a typical Linux host, often with sudo. Pick a uid with no account on
# the host.
RUN groupadd --system --gid 10001 wallgame && \
    useradd --system --uid 10001 --gid 10001 --no-create-home \
      --home-dir /nonexistent --shell /usr/sbin/nologin wallgame
USER 10001:10001

# Start the server by default, this can be overwritten at runtime
EXPOSE 3000
CMD [ "bun", "run", "start" ]
