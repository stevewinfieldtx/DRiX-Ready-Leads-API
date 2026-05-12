FROM python:3.11-slim

# Install Node.js 20
RUN apt-get update && \
    apt-get install -y curl gcc pkg-config libcairo2-dev && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y nodejs && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Install Maigret
RUN pip install --no-cache-dir maigret

# Create app directory
WORKDIR /app

# Install Node dependencies
COPY package.json .
RUN npm install --production

# Copy app code
COPY server.js .

# Create reports directory
RUN mkdir -p /tmp/drix-reports

# Expose port (Railway sets PORT env var)
EXPOSE 3400

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD curl -f http://localhost:${PORT:-3400}/health || exit 1

CMD ["node", "server.js"]
