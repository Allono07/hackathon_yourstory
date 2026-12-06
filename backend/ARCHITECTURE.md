# Driver Tracking Backend - Modular Architecture

This backend follows SOLID principles and is organized into modular, scalable layers.

## Architecture Overview

```
src/
├── config/          # Configuration and initialization
│   ├── database.js  # Database connection (Singleton)
│   ├── dbInit.js    # Database table initialization
│   └── constants.js # Application constants
├── services/        # Business logic layer
│   ├── residentService.js
│   ├── driverService.js
│   ├── checkpointService.js
│   └── alertService.js
├── controllers/     # HTTP request handlers
│   ├── residentController.js
│   ├── driverController.js
│   ├── checkpointController.js
│   └── alertController.js
├── routes/          # Route definitions
│   ├── residentRoutes.js
│   ├── driverRoutes.js
│   ├── checkpointRoutes.js
│   ├── alertRoutes.js
│   └── index.js
├── middleware/      # Express middleware
│   ├── validators.js
│   └── errorHandler.js
└── utils/           # Utility modules
    └── websocketManager.js
```

## SOLID Principles Applied

### Single Responsibility Principle (SRP)
- Each class/module has one reason to change
- Services handle business logic only
- Controllers handle HTTP requests only
- Routes define endpoints only
- Middleware handles cross-cutting concerns

### Open/Closed Principle (OCP)
- Services can be extended without modifying existing code
- New routes/controllers can be added without changing core logic
- Validation rules are configurable

### Liskov Substitution Principle (LSP)
- Services can be swapped with alternative implementations
- Database layer abstracted through the Database class

### Interface Segregation Principle (ISP)
- Each service exposes only the methods it needs
- Controllers depend only on the service methods they use

### Dependency Inversion Principle (DIP)
- Controllers depend on service abstractions
- Services depend on database abstraction
- High-level modules don't depend on low-level modules

## Layer Responsibilities

### Config Layer
- **database.js**: Singleton pattern for database connection pool
- **dbInit.js**: Database schema initialization
- **constants.js**: Centralized configuration values

### Service Layer (Business Logic)
- Handles all business rules and data manipulation
- Independent of HTTP/WebSocket transport
- Can be tested in isolation
- Examples:
  - `residentService`: CRUD operations for residents
  - `driverService`: Location tracking, proximity detection
  - `checkpointService`: Checkpoint management
  - `alertService`: Alert retrieval and filtering

### Controller Layer
- Handles HTTP requests/responses
- Validates input (via middleware)
- Calls appropriate service methods
- Returns formatted responses
- Minimal business logic

### Routes Layer
- Defines API endpoints
- Applies validation middleware
- Maps endpoints to controller methods
- Centralized in `routes/index.js`

### Middleware Layer
- **validators.js**: Input validation rules (express-validator)
- **errorHandler.js**: Global error handling, async wrapper

### Utils Layer
- **websocketManager.js**: WebSocket lifecycle management
- Handles real-time communication
- Manages driver inactivity checking

## API Endpoints

### Residents
- `POST /api/residents` - Create/update resident
- `GET /api/residents` - List all residents
- `GET /api/residents/nearby?lat=X&lng=Y&radius=Z` - Find nearby residents
- `GET /api/residents/:id` - Get resident by ID
- `DELETE /api/residents/:id` - Delete resident

### Driver Location
- `POST /api/location/update` - Update driver location
- `POST /api/location/stop` - Stop tracking driver
- `GET /api/location/history/:driverId` - Get location history

### Checkpoints
- `GET /api/checkpoints` - List all checkpoints
- `POST /api/checkpoints` - Create checkpoint
- `GET /api/checkpoints/:id` - Get checkpoint by ID
- `PUT /api/checkpoints/:id` - Update checkpoint
- `DELETE /api/checkpoints/:id` - Delete checkpoint

### Alerts
- `GET /api/alerts/recent` - Get recent alerts
- `GET /api/alerts/driver/:driverId` - Get alerts by driver
- `GET /api/alerts/checkpoint/:checkpointId` - Get alerts by checkpoint

### Health & Dashboard
- `GET /health` - Health check
- `GET /dashboard` - Serve dashboard HTML

## Running the Application

### Old server (monolithic)
```bash
node server.js
```

### New server (modular)
```bash
node server-new.js
```

Or update `package.json`:
```json
{
  "scripts": {
    "start": "node server-new.js",
    "dev": "nodemon server-new.js"
  }
}
```

## Benefits of This Architecture

1. **Testability**: Each layer can be tested independently
2. **Maintainability**: Easy to locate and modify specific functionality
3. **Scalability**: New features can be added without touching existing code
4. **Reusability**: Services can be used by multiple controllers/routes
5. **Separation of Concerns**: Clear boundaries between layers
6. **Dependency Injection**: Easy to mock dependencies for testing
7. **Error Handling**: Centralized error handling middleware
8. **Validation**: Reusable validation rules

## Future Enhancements

- Add authentication middleware
- Implement caching layer (Redis)
- Add unit and integration tests
- Add API documentation (Swagger/OpenAPI)
- Implement rate limiting
- Add logging service (Winston/Morgan)
- Add database migrations (node-pg-migrate)
- Implement repository pattern for data access

## Environment Variables

Create a `.env` file:
```
PORT=3000
DATABASE_URL=postgresql://user:password@localhost:5432/driver_tracking
PROXIMITY_THRESHOLD=100
INACTIVITY_THRESHOLD=300
CORS_ORIGIN=*
```
