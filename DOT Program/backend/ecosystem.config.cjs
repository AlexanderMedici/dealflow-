module.exports = {
  apps: [
    {
      name: 'dot-tracker',
      script: 'server.js',
      cwd: __dirname,
      watch: false,
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 10,
      min_uptime: '30s',
      out_file: './logs/out.log',
      error_file: './logs/error.log',
      time: true,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
}
